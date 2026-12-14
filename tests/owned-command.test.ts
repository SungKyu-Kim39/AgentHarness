import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OwnedCommand } from '../distribution/owned-command';
test('owned execution preserves fragmented UTF-8, bounds output and propagates the real exit code', { skip: process.platform === 'win32' }, async t => {
  const owner = new OwnedCommand(''); t.after(() => owner.close());
  const result = await owner.run({ executable: process.execPath, args: ['-e', `const b=Buffer.from('한국어');process.stdout.write(b.subarray(0,2));setTimeout(()=>{process.stdout.write(b.subarray(2));process.exitCode=7},20)`], cwd: process.cwd(), env: {} });
  assert.equal(result.exitCode, 7); assert.equal(result.output, '한국어'); assert.equal(result.stdout, '한국어');
  const large = await owner.run({ executable: process.execPath, args: ['-e', "process.stdout.write('x'.repeat(200000))"], cwd: process.cwd(), env: {} });
  assert.equal(large.output.length, 160000); assert.equal(large.outputTruncated, true);
});
test('user cancellation confirms the owned command exits before returning and close prevents new runs', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const owner = new OwnedCommand(''), abort = new AbortController();
  const run = owner.run({ executable: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: process.cwd(), env: {} }, abort.signal);
  setTimeout(() => abort.abort(), 75); const stopped = await run;
  assert.equal(stopped.cancelled, true); assert.equal(owner.stoppingUnconfirmed, false);
  await owner.close(); assert.throws(() => owner.run({ executable: process.execPath, args: [], cwd: process.cwd(), env: {} }), /종료 중/);
});

test('the process supervisor preserves natural child exits while its parent stdin remains open', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const owner = new OwnedCommand(''); t.after(() => owner.close());
  for (const code of [0, 7]) {
    const result = await owner.run({ executable: 'python3', args: ['-I', '-B', 'scripts/sidecar-supervisor.py', process.execPath, '-e', `process.stdout.write('FINISHED');process.exitCode=${code}`], cwd: process.cwd(), env: { PATH: process.env.PATH } });
    assert.equal(result.exitCode, code); assert.equal(result.output, 'FINISHED');
  }
});

test('OwnedCommand recovers after stop confirmation timeout instead of permanently locking out new runs', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const owner = new OwnedCommand('', 80);
  t.after(() => owner.close());
  const abort = new AbortController();
  const script = `const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 350)'], { detached: true, stdio: ['ignore', 1, 2] }).unref();
    process.stdout.write('READY');
    setInterval(() => {}, 1000);`;
  let ready!: () => void;
  const readyPromise = new Promise<void>(resolve => { ready = resolve; });
  const run = owner.run(
    { executable: process.execPath, args: ['-e', script], cwd: process.cwd(), env: {} },
    abort.signal,
    false,
    out => { if (out.includes('READY')) ready(); },
  );
  await readyPromise;
  abort.abort();
  await assert.rejects(() => run, /종료를 확인하지 못했습니다/);
  assert.equal(owner.stoppingUnconfirmed, false);
  const next = await owner.run({ executable: process.execPath, args: ['-e', "process.stdout.write('RECOVERED')"], cwd: process.cwd(), env: {} });
  assert.equal(next.exitCode, 0);
  assert.equal(next.output, 'RECOVERED');
});
