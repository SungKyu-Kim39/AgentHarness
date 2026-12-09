import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostLifecycle } from '../distribution/ned/host-lifecycle';

test('HostLifecycle shuts down idle headless host after grace timer and cancels on CLI attach', async () => {
  let shutdowns = 0;
  const lc = new HostLifecycle('headless', {
    graceMs: 60,
    onIdleShutdown: () => { shutdowns++; },
  });

  lc.armInitialHeadlessIdle();
  assert.equal(lc.state().graceActive, true);

  // CLI peer connects before grace expires -> cancels shutdown
  lc.onCliPeersChanged(1);
  assert.equal(lc.state().graceActive, false);
  assert.equal(lc.canStopImmediately().ok, false);

  await new Promise(r => setTimeout(r, 90));
  assert.equal(shutdowns, 0);

  // Last CLI peer detaches -> arms grace timer
  lc.onCliPeersChanged(0);
  assert.equal(lc.state().graceActive, true);
  assert.equal(lc.canStopImmediately().ok, true);

  await new Promise(r => setTimeout(r, 100));
  assert.equal(shutdowns, 1);
  lc.dispose();
});

test('HostLifecycle keeps host alive in headless mode when Zed closes with active CLI peers', async () => {
  let shutdowns = 0;
  const lc = new HostLifecycle('gui', {
    graceMs: 50,
    onIdleShutdown: () => { shutdowns++; },
  });

  lc.onEditorStarted();
  lc.onCliPeersChanged(2);
  assert.equal(lc.state().mode, 'gui');
  assert.equal(lc.state().editorRunning, true);

  // Closing Zed while CLI peers exist transitions to headless instead of shutting down
  assert.equal(lc.onEditorClosed(), 'keep-headless');
  assert.equal(lc.state().mode, 'headless');
  assert.equal(lc.state().editorRunning, false);
  assert.equal(lc.state().graceActive, false);

  await new Promise(r => setTimeout(r, 80));
  assert.equal(shutdowns, 0);

  // Promoting back to GUI works cleanly
  lc.onEditorStarted();
  assert.equal(lc.state().mode, 'gui');
  assert.equal(lc.canStopImmediately().ok, false);

  // All CLI peers leave while Zed is open -> no idle shutdown
  lc.onCliPeersChanged(0);
  assert.equal(lc.state().graceActive, false);

  // Closing Zed with 0 CLI peers shuts down immediately
  assert.equal(lc.onEditorClosed(), 'shutdown-now');
  lc.dispose();
});
