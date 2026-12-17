import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PINNED_OPENCODE_TUI_FILES, patchOpenCodeCliTui } from '../scripts/patch-ned-cli-tui.mjs';

const root = path.resolve(import.meta.dirname, '..');
const cachedSource = path.join(root, '.cache', 'opencode', 'source');

test('patchOpenCodeCliTui deterministically brands pinned OpenCode 2.4.4 TUI as Ned and rejects tampered input', { skip: !existsSync(path.join(cachedSource, 'packages/tui/src/logo.ts')) }, async t => {
  const stage = await mkdtemp(path.join(tmpdir(), 'ned-cli-tui-brand-'));
  t.after(async () => {
    await rm(stage, { recursive: true, force: true });
  });

  for (const rel of Object.keys(PINNED_OPENCODE_TUI_FILES)) {
    const dest = path.join(stage, rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(path.join(cachedSource, rel), dest);
  }

  const result = await patchOpenCodeCliTui(stage);
  assert.equal(result.changes.length, Object.keys(PINNED_OPENCODE_TUI_FILES).length);

  const logo = await readFile(path.join(stage, 'packages/tui/src/logo.ts'), 'utf8');
  assert.match(logo, /█▀▀▄ █▀▀█ █▀▀█/);
  assert.doesNotMatch(logo, /█▀▀█ █▀▀█ █▀▀█ █▀▀▄/);

  const footer = await readFile(path.join(stage, 'packages/tui/src/feature-plugins/home/footer.tsx'), 'utf8');
  assert.match(footer, /NED_CLI_VERSION/);

  const app = await readFile(path.join(stage, 'packages/tui/src/app.tsx'), 'utf8');
  assert.doesNotMatch(app, /setTerminalTitle\(renderer, "OpenCode"\)/);
  assert.doesNotMatch(app, /setTerminalTitle\(renderer, `OC \|/);
  assert.match(app, /setTerminalTitle\(renderer, "Ned"\)/);
  assert.match(app, /setTerminalTitle\(renderer, `Ned \|/);

  const presentation = await readFile(path.join(stage, 'packages/tui/src/util/presentation.ts'), 'utf8');
  assert.match(presentation, /ned -s /);
  assert.doesNotMatch(presentation, /opencode -s /);

  // Re-patching an already-patched tree must fail closed due to pinned SHA-256 mismatch
  await assert.rejects(() => patchOpenCodeCliTui(stage), /source mismatch/);
});

test('Rust ned launcher runs --internal-prepare helper and directly executes child with live stdin and clean lease shutdown', async t => {
  let hasRustc = false;
  try {
    execFileSync('rustc', ['--version'], { stdio: 'ignore' });
    hasRustc = true;
  } catch {}
  if (!hasRustc) {
    t.skip('rustc not installed');
    return;
  }

  const stage = await mkdtemp(path.join(tmpdir(), 'ned-rust-launcher-'));
  t.after(async () => {
    await rm(stage, { recursive: true, force: true });
  });

  const launcherBin = path.join(stage, process.platform === 'win32' ? 'ned.exe' : 'ned');
  execFileSync('rustc', ['--edition', '2021', path.join(root, 'distribution/ned/cli-launcher/main.rs'), '-o', launcherBin], {
    stdio: 'pipe',
  });

  const detachMarker = path.join(stage, 'detached.txt');
  const fakeTarget = path.join(stage, 'fake-opencode.mjs');
  await writeFile(fakeTarget, [
    'let input = "";',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data", c => { input += c; });',
    'process.stdin.on("end", () => {',
    '  process.stdout.write(JSON.stringify({',
    '    stdin: input.trim(),',
    '    nedVersion: process.env.NED_CLI_VERSION,',
    '    runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null,',
    '    args: process.argv.slice(2),',
    '  }) + "\\n");',
    '  process.exit(0);',
    '});',
    'process.stdin.resume();',
  ].join('\n'), 'utf8');

  const fakeHelper = path.join(stage, 'fake-cli.cjs');
  await writeFile(fakeHelper, [
    'const fs = require("node:fs");',
    'if (process.argv[2] !== "--internal-prepare") process.exit(99);',
    'const spec = {',
    '  action: "exec",',
    `  program: ${JSON.stringify(process.execPath)},`,
    `  cwd: ${JSON.stringify(stage)},`,
    `  args: [${JSON.stringify(fakeTarget)}, ...process.argv.slice(3)],`,
    '  envSet: { NED_CLI_VERSION: "Ned 0.5.0 · rebuild 1" },',
    '  envRemove: ["ELECTRON_RUN_AS_NODE"],',
    '};',
    'process.stdout.write("NED_CLI_SPEC:" + JSON.stringify(spec) + "\\n");',
    'process.stdin.resume();',
    `process.stdin.once("end", () => { fs.writeFileSync(${JSON.stringify(detachMarker)}, "DETACHED_OK"); process.exit(0); });`,
  ].join('\n'), 'utf8');

  const result = await new Promise((resolve, reject) => {
    const child = spawn(launcherBin, ['--server', 'http://127.0.0.1:9999'], {
      env: {
        ...process.env,
        NED_CLI_NODE_EXECUTABLE: process.execPath,
        NED_CLI_SCRIPT: fakeHelper,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.once('error', reject);
    child.once('exit', code => resolve({ code, stdout, stderr }));
    child.stdin.end('USER_TYPED_HELLO_NED\n');
  });

  assert.equal(result.code, 0, `launcher exited ${result.code}: ${result.stderr}`);
  const payload = JSON.parse(result.stdout.trim());
  assert.equal(payload.stdin, 'USER_TYPED_HELLO_NED');
  assert.equal(payload.nedVersion, 'Ned 0.5.0 · rebuild 1');
  assert.equal(payload.runAsNode, null);
  assert.deepEqual(payload.args, ['--server', 'http://127.0.0.1:9999']);
  assert.equal(await readFile(detachMarker, 'utf8'), 'DETACHED_OK');

  // Verify keepHelper: false (used by `ned acp` lease handoff) reaps helper immediately while child still runs
  const helperExitedMarker = path.join(stage, 'helper-exited.txt');
  const handoffTarget = path.join(stage, 'fake-agent.cjs');
  await writeFile(handoffTarget, [
    'const fs = require("node:fs");',
    `const marker = ${JSON.stringify(helperExitedMarker)};`,
    'const deadline = Date.now() + 3000;',
    '(function poll() {',
    '  if (fs.existsSync(marker)) {',
    '    process.stdout.write("HELPER_REAPED_BEFORE_CHILD_EXIT\\n");',
    '    process.exit(0);',
    '  }',
    '  if (Date.now() > deadline) { process.exit(42); }',
    '  setTimeout(poll, 25);',
    '})();',
  ].join('\n'), 'utf8');

  const handoffHelper = path.join(stage, 'fake-acp-cli.cjs');
  await writeFile(handoffHelper, [
    'const fs = require("node:fs");',
    'const spec = {',
    '  action: "exec",',
    `  program: ${JSON.stringify(process.execPath)},`,
    `  cwd: ${JSON.stringify(stage)},`,
    `  args: [${JSON.stringify(handoffTarget)}],`,
    '  envSet: {},',
    '  envRemove: [],',
    '  keepHelper: false,',
    '};',
    'process.stdout.write("NED_CLI_SPEC:" + JSON.stringify(spec) + "\\n");',
    `fs.writeFileSync(${JSON.stringify(helperExitedMarker)}, "EXITED");`,
    'process.exit(0);',
  ].join('\n'), 'utf8');

  const handoffResult = await new Promise((resolve, reject) => {
    const child = spawn(launcherBin, ['acp'], {
      env: {
        ...process.env,
        NED_CLI_NODE_EXECUTABLE: process.execPath,
        NED_CLI_SCRIPT: handoffHelper,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.once('error', reject);
    child.once('exit', code => resolve({ code, stdout, stderr }));
  });
  assert.equal(handoffResult.code, 0, `handoff launcher exited ${handoffResult.code}: ${handoffResult.stderr}`);
  assert.equal(handoffResult.stdout.trim(), 'HELPER_REAPED_BEFORE_CHILD_EXIT');
});
