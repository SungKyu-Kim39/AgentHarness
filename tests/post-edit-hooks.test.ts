import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Redactor } from '../src/main/config';
import { PostEditHooks } from '../distribution/post-edit-hooks';
import { HostTools } from '../distribution/host-tools';

const testResources = process.env.NED_TEST_RESOURCES ?? process.cwd();
const isWin = process.platform === 'win32';

function hookCmd(pyCode: string, jsCode: string, extraArgs: string[] = []) {
  if (isWin) {
    const py = process.env.NED_TEST_CURRENT_PYTHON
      ?? (process.env.NED_TEST_NODE ? path.join(path.dirname(process.env.NED_TEST_NODE), 'resources/runtime/windows-x64/openviking/python/python.exe') : 'python');
    return { command: py, args: ['-c', pyCode, ...extraArgs] };
  }
  return { command: process.execPath, args: ['-e', jsCode, ...extraArgs] };
}

test('PostEditHooks pins .ned/hooks.json SHA-256 via explicit approval and re-prompts on file change', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-root-'));
  const project = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-project-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  await mkdir(path.join(project, '.ned'), { recursive: true });
  const hookConfigV1 = {
    schemaVersion: 1,
    postEdit: [
      {
        name: 'check-ts',
        extensions: ['.ts'],
        ...hookCmd('import sys; print("OK:" + sys.argv[1])', 'process.stdout.write("OK:" + process.argv[1])', ['{file}']),
        timeoutMs: 10000,
      },
    ],
  };
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify(hookConfigV1, null, 2));

  let explicitApprovals = 0;
  const redactor = new Redactor();
  redactor.add('SUPER_SECRET_KEY_123');
  const hooks = new PostEditHooks(root, testResources, {
    approveExplicit: async (_msg, detail) => {
      explicitApprovals++;
      assert.match(detail, /SHA-256:/);
      assert.match(detail, explicitApprovals === 1 ? /check-ts/ : /fail-check/);
      return true;
    },
    redactor,
  });
  t.after(async () => { await hooks.close(); });

  // Non-matching extension should not prompt or run
  const noMatch = await hooks.runForEdit('ses_1', project, 'README.md');
  assert.equal(noMatch, undefined);
  assert.equal(explicitApprovals, 0);

  // First matching edit prompts explicitly and succeeds without verbose output
  const first = await hooks.runForEdit('ses_1', project, 'src/index.ts');
  assert.equal(explicitApprovals, 1);
  assert.equal(first?.length, 1);
  assert.equal(first?.[0].status, 'passed');
  assert.equal(first?.[0].exitCode, 0);
  assert.equal(first?.[0].output, undefined);

  // Second edit with unchanged hooks.json reuses pinned SHA-256 without prompting
  const second = await hooks.runForEdit('ses_1', project, 'src/other.ts');
  assert.equal(explicitApprovals, 1);
  assert.equal(second?.[0].status, 'passed');

  // Modifying hooks.json changes SHA-256 and forces fresh explicit approval; failing hook redacts secrets
  const hookConfigV2 = {
    schemaVersion: 1,
    postEdit: [
      {
        name: 'fail-check',
        extensions: ['.ts'],
        ...hookCmd(
          'import sys; print("ERR token=SUPER_SECRET_KEY_123", file=sys.stderr); sys.exit(2)',
          'console.error("ERR token=SUPER_SECRET_KEY_123"); process.exit(2);',
        ),
        timeoutMs: 10000,
      },
    ],
  };
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify(hookConfigV2, null, 2));

  const third = await hooks.runForEdit('ses_1', project, 'src/index.ts');
  assert.equal(explicitApprovals, 2);
  assert.equal(third?.[0].status, 'failed');
  assert.equal(third?.[0].exitCode, 2);
  assert.ok(third?.[0].output?.includes('ERR token='));
  assert.ok(!third?.[0].output?.includes('SUPER_SECRET_KEY_123'));
});

test('PostEditHooks denial skips without repeated popups and cancel stops running hook', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-deny-'));
  const project = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-deny-proj-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  await mkdir(path.join(project, '.ned'), { recursive: true });
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify({
    schemaVersion: 1,
    postEdit: [{ name: 'deny-me', extensions: ['.py'], ...hookCmd('import sys; sys.exit(0)', 'process.exit(0)') }],
  }));

  let prompts = 0;
  const hooks = new PostEditHooks(root, testResources, {
    approveExplicit: async () => { prompts++; return false; },
    redactor: new Redactor(),
  });
  t.after(async () => { await hooks.close(); });

  const r1 = await hooks.runForEdit('ses_1', project, 'app.py');
  const r2 = await hooks.runForEdit('ses_1', project, 'app.py');
  assert.equal(prompts, 1);
  assert.equal(r1?.[0].status, 'skipped');
  assert.equal(r2?.[0].status, 'skipped');

  // Now test cancel() on a slow approved hook
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify({
    schemaVersion: 1,
    postEdit: [{ name: 'slow', extensions: ['.py'], ...hookCmd('import time; time.sleep(30)', 'setTimeout(() => {}, 30000)'), timeoutMs: 30000 }],
  }));
  const slowHooks = new PostEditHooks(root, testResources, {
    approveExplicit: async () => true,
    redactor: new Redactor(),
  });
  t.after(async () => { await slowHooks.close(); });

  const pending = slowHooks.runForEdit('ses_cancel', project, 'slow.py');
  await new Promise(resolve => setTimeout(resolve, 150));
  slowHooks.cancel('ses_cancel');
  const cancelledResult = await pending;
  await slowHooks.stopped('ses_cancel');
  assert.equal(cancelledResult?.[0].status, 'skipped');
});

test('HostTools propose_edit runs post-edit hook after write and attaches failure output without reverting file', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-host-hooks-root-'));
  const project = await mkdtemp(path.join(os.tmpdir(), 'ned-host-hooks-proj-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  await mkdir(path.join(project, '.ned'), { recursive: true });
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify({
    schemaVersion: 1,
    postEdit: [
      {
        name: 'lint',
        extensions: ['.js'],
        ...hookCmd(
          'import sys; print("lint failed on " + sys.argv[1], file=sys.stderr); sys.exit(1)',
          'console.error("lint failed on " + process.argv[1]); process.exit(1);',
          ['{file}'],
        ),
        timeoutMs: 10000,
      },
    ],
  }));

  let explicitCalled = 0;
  const tools = new HostTools(root, testResources, {
    project: async () => project,
    approve: async () => true,
    approveExplicit: async () => { explicitCalled++; return true; },
    approveEdit: async () => ({ approved: true, autoApproveRequest: false }),
    knowledge: () => undefined,
    redactor: new Redactor(),
  });
  t.after(async () => { await tools.close(); });

  const raw = await tools.call('propose_edit', { path: 'demo.js', content: 'const x = 1;\n' }, 'ses_edit');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.status, 'applied');
  assert.equal(explicitCalled, 1);
  assert.equal(parsed.hooks?.[0]?.name, 'lint');
  assert.equal(parsed.hooks?.[0]?.status, 'failed');
  assert.match(parsed.hooks?.[0]?.output ?? '', /lint failed on demo\.js/);
  // File edit stays applied on disk
  assert.equal(await readFile(path.join(project, 'demo.js'), 'utf8'), 'const x = 1;\n');

  // Revoking hook trust forces fresh explicit approval on next edit
  await tools.revokePostEditHookTrust();
  await tools.call('propose_edit', { path: 'demo.js', content: 'const x = 2;\n' }, 'ses_edit');
  assert.equal(explicitCalled, 2);
});

test('PostEditHooks deduplicates concurrent trust prompts for the same project hash', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-conc-root-'));
  const project = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-conc-proj-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  await mkdir(path.join(project, '.ned'), { recursive: true });
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify({
    schemaVersion: 1,
    postEdit: [{ name: 'ok', extensions: ['.ts'], ...hookCmd('import sys; sys.exit(0)', 'process.exit(0)') }],
  }));

  let prompts = 0;
  const hooks = new PostEditHooks(root, testResources, {
    approveExplicit: async () => {
      prompts++;
      await new Promise(resolve => setTimeout(resolve, 60));
      return true;
    },
    redactor: new Redactor(),
  });
  t.after(async () => { await hooks.close(); });

  const [r1, r2] = await Promise.all([
    hooks.runForEdit('ses_a', project, 'a.ts'),
    hooks.runForEdit('ses_b', project, 'b.ts'),
  ]);
  assert.equal(prompts, 1);
  assert.equal(r1?.[0].status, 'passed');
  assert.equal(r2?.[0].status, 'passed');
});

test('PostEditHooks tracks .ned/hooks.json presence and emits session ID, and HostTools notifies onFileEdited for spec_workflow init', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-hud-root-'));
  const project = await mkdtemp(path.join(os.tmpdir(), 'ned-hooks-hud-proj-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  const edited: string[] = [];
  const hookEvents: Array<{ session?: string; status: string }> = [];
  const tools = new HostTools(root, testResources, {
    project: async () => project,
    approve: async () => true,
    approveExplicit: async () => true,
    approveEdit: async () => ({ approved: true, autoApproveRequest: false }),
    knowledge: () => undefined,
    redactor: new Redactor(),
    onFileEdited: (_session, _project, filePath) => { edited.push(filePath); },
    onHookResult: summary => { hookEvents.push({ session: summary.session, status: summary.status }); },
  });
  t.after(async () => { await tools.close(); });

  assert.equal(await tools.refreshConfiguredHooks(project), false);
  assert.equal(tools.hasConfiguredHooks(project), false);

  const specRaw = await tools.call('spec_workflow', { operation: 'init', feature: 'hud-check', title: 'HUD Check' }, 'ses_spec');
  const specRes = JSON.parse(specRaw);
  assert.equal(specRes.status, 'created');
  assert.equal(edited.length, 3);
  assert.ok(edited.includes('specs/hud-check/spec.md'));

  await mkdir(path.join(project, '.ned'), { recursive: true });
  await writeFile(path.join(project, '.ned', 'hooks.json'), JSON.stringify({
    schemaVersion: 1,
    postEdit: [{ name: 'ok', extensions: ['.js'], ...hookCmd('import sys; sys.exit(0)', 'process.exit(0)') }],
  }));
  assert.equal(await tools.refreshConfiguredHooks(project), true);
  assert.equal(tools.hasConfiguredHooks(project), true);

  await tools.call('propose_edit', { path: 'hello.js', content: 'console.log(1);\n' }, 'ses_spec');
  assert.equal(hookEvents.length, 1);
  assert.equal(hookEvents[0].session, 'ses_spec');
  assert.equal(hookEvents[0].status, 'passed');
});
