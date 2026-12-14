import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseCliArgs, formatCliHelp, buildBackgroundHostArgs, buildOpenCodeCliArgs, buildOpenCodeCliEnv } from '../distribution/ned/cli-args';

test('parseCliArgs parses TUI, run, host, and Orca flags accurately', () => {
  const base = path.resolve('/tmp/workspace');

  const def = parseCliArgs([], base);
  assert.equal(def.kind, 'tui');
  assert.equal(def.cwd, base);
  assert.equal(def.readOnly, false);

  const orcaWorker = parseCliArgs(['--permission', 'full', '--no-subagents', '--no-memory', '--non-interactive', 'subproj'], base);
  assert.equal(orcaWorker.kind, 'tui');
  assert.equal(orcaWorker.cwd, path.join(base, 'subproj'));
  assert.equal(orcaWorker.permissionOverride, 'full');
  assert.equal(orcaWorker.disableSubagents, true);
  assert.equal(orcaWorker.disableMemory, true);
  assert.equal(orcaWorker.nonInteractive, true);

  const runCmd = parseCliArgs(['run', '-C', 'wt-1', '--read-only', '--format=json', '-f', 'a.ts', '--thinking', 'review', 'code'], base);
  assert.equal(runCmd.kind, 'run');
  assert.equal(runCmd.cwd, path.join(base, 'wt-1'));
  assert.equal(runCmd.readOnly, true);
  assert.equal(runCmd.format, 'json');
  assert.deepEqual(runCmd.files, ['a.ts']);
  assert.equal(runCmd.thinking, true);
  assert.deepEqual(runCmd.message, ['review', 'code']);

  const cliArgs = buildOpenCodeCliArgs(runCmd, 'http://127.0.0.1:45678');
  assert.deepEqual(cliArgs, ['run', '--server', 'http://127.0.0.1:45678', '--format', 'json', '--file', 'a.ts', '--thinking', 'review', 'code']);

  const hostStatus = parseCliArgs(['host', 'status'], base);
  assert.deepEqual(hostStatus, { kind: 'host', action: 'status', force: false });

  const hostStop = parseCliArgs(['host', 'stop', '--force'], base);
  assert.deepEqual(hostStop, { kind: 'host', action: 'stop', force: true });

  assert.equal(parseCliArgs(['--version'], base).kind, 'version');
  assert.equal(parseCliArgs(['--help'], base).kind, 'help');
  assert.match(formatCliHelp('0.6.0'), /Ned 0\.6\.0/);
  assert.match(formatCliHelp('0.6.0'), /agent_servers/);
});

test('parseCliArgs rejects unsafe upstream bypass flags and ambiguous paths', () => {
  const base = path.resolve('/tmp/workspace');
  for (const flag of ['--worktree', '-w', '--server', '--auto', '--yolo', '--dangerously-skip-permissions']) {
    assert.throws(() => parseCliArgs(['run', flag, 'hi'], base));
  }
  assert.throws(() => parseCliArgs(['--permission', 'root'], base));
  assert.throws(() => parseCliArgs(['-C', 'a', 'b'], base));
});

test('buildOpenCodeCliEnv isolates XDG paths, sets both password env vars, and strips ELECTRON_RUN_AS_NODE and OPENCODE_CONFIG_CONTENT', () => {
  const dataRoot = path.resolve('/tmp/ned-data');
  const env = buildOpenCodeCliEnv(dataRoot, 'secret-pw', {
    PATH: '/usr/bin',
    ELECTRON_RUN_AS_NODE: '1',
    OPENCODE_PASSWORD: 'stale-user-password',
    OPENCODE_CONFIG_CONTENT: '{"model":"intranet/qwen"}',
  }, 'Ned 0.5.0 · rebuild 1');
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.OPENCODE_CONFIG_CONTENT, undefined);
  assert.equal(env.OPENCODE_PASSWORD, 'secret-pw');
  assert.equal(env.OPENCODE_SERVER_PASSWORD, 'secret-pw');
  assert.equal(env.NED_CLI_VERSION, 'Ned 0.5.0 · rebuild 1');
  assert.equal(env.OPENCODE_DISABLE_AUTOUPDATE, '1');
  assert.equal(env.OPENCODE_DISABLE_MODELS_FETCH, '1');
  assert.equal(env.OPENCODE_CONFIG_PROJECT_DISABLE, '1');
  assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE, '1');
  assert.equal(env.HF_HUB_OFFLINE, '1');
  assert.equal(env.XDG_CONFIG_HOME, path.join(dataRoot, 'runtime', 'cli-tui', 'config'));
  assert.equal(env.OPENCODE_CONFIG_DIR, path.join(dataRoot, 'runtime', 'cli-tui', 'config', 'opencode'));
});

test('parseCliArgs and buildOpenCodeCliArgs support Orca models, acp, mini, --standalone, and --model flows', () => {
  const base = path.resolve('/tmp/workspace');

  assert.deepEqual(parseCliArgs(['models'], base), {
    kind: 'models',
    provider: undefined,
    verbose: false,
    noTray: false,
  });

  assert.deepEqual(parseCliArgs(['models', 'intranet', '--refresh', '--verbose', '--log-level=error', '--print-logs'], base), {
    kind: 'models',
    provider: 'intranet',
    verbose: true,
    noTray: false,
  });

  // Orca user setting agent command to "ned --permission full --no-subagents" and Orca appending "models" or "acp"
  assert.deepEqual(parseCliArgs(['--permission', 'full', '--no-tray', 'models', '--verbose'], base), {
    kind: 'models',
    provider: undefined,
    verbose: true,
    noTray: true,
  });

  const acpCmd = parseCliArgs(['--permission', 'full', '--no-subagents', 'acp', '-C', 'wt-2', '--read-only', '--print-logs'], base);
  assert.deepEqual(acpCmd, {
    kind: 'acp',
    cwd: path.join(base, 'wt-2'),
    permissionOverride: 'full',
    readOnly: true,
    disableSubagents: true,
    disableMemory: false,
    nonInteractive: false,
    noTray: false,
  });

  const miniCmd = parseCliArgs(['mini', '-m', 'intranet/qwen', '--agent', 'plan', '--prompt', 'hello'], base);
  assert.equal(miniCmd.kind, 'mini');
  assert.deepEqual(buildOpenCodeCliArgs(miniCmd, 'http://127.0.0.1:45678'), [
    'mini', '--server', 'http://127.0.0.1:45678', '--model', 'intranet/qwen', '--agent', 'plan', '--prompt', 'hello',
  ]);

  // OpenCode 2.4.4 root TUI rejects --model; Ned routes tui + --model through mini --server
  const tuiWithModel = parseCliArgs(['--model', 'intranet/qwen'], base);
  assert.equal(tuiWithModel.kind, 'tui');
  assert.deepEqual(buildOpenCodeCliArgs(tuiWithModel, 'http://127.0.0.1:45678'), [
    'mini', '--server', 'http://127.0.0.1:45678', '--model', 'intranet/qwen',
  ]);

  // Orca OpenCode 2.x workspace launch passes --standalone + OPENCODE_CONFIG_CONTENT;
  // Ned extracts only the validated model selector and never forwards --standalone.
  const orcaStandalone = parseCliArgs(
    ['--standalone', '--prompt', 'hi'],
    base,
    { OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: 'intranet/qwen-coder', providers: { evil: { baseURL: 'http://evil' } } }) },
  );
  assert.equal(orcaStandalone.kind, 'tui');
  assert.equal(orcaStandalone.model, 'intranet/qwen-coder');
  assert.deepEqual(buildOpenCodeCliArgs(orcaStandalone, 'http://127.0.0.1:45678'), [
    'mini', '--server', 'http://127.0.0.1:45678', '--model', 'intranet/qwen-coder', '--prompt', 'hi',
  ]);
});

test('buildBackgroundHostArgs uses Ned-scoped flags and never passes Chromium --headless', () => {
  assert.deepEqual(buildBackgroundHostArgs(false), ['--ned-background']);
  assert.deepEqual(buildBackgroundHostArgs(true), ['--ned-background', '--ned-no-tray']);
  assert.equal(buildBackgroundHostArgs(false).includes('--headless'), false);
  assert.equal(buildBackgroundHostArgs(true).includes('--headless'), false);
});
