import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostLifecycle } from '../distribution/ned/host-lifecycle';

test('HostLifecycle shuts down idle headless host after grace timer and cancels on CLI/ACP attach', async () => {
  let shutdowns = 0;
  const lc = new HostLifecycle('headless', {
    graceMs: 60,
    onIdleShutdown: () => { shutdowns++; },
  });

  lc.armInitialHeadlessIdle();
  assert.equal(lc.state().mode, 'headless');
  assert.equal(lc.state().pinned, false);
  assert.equal(lc.state().graceActive, true);

  // CLI/ACP peer connects before grace expires -> cancels shutdown
  lc.onCliPeersChanged(1);
  assert.equal(lc.state().graceActive, false);
  assert.equal(lc.canStopImmediately().ok, false);

  await new Promise(r => setTimeout(r, 90));
  assert.equal(shutdowns, 0);

  // Last peer detaches -> arms grace timer
  lc.onCliPeersChanged(0);
  assert.equal(lc.state().graceActive, true);
  assert.equal(lc.canStopImmediately().ok, true);

  await new Promise(r => setTimeout(r, 100));
  assert.equal(shutdowns, 1);
  lc.dispose();
});

test('HostLifecycle keeps user-pinned tray host alive at zero clients and supports promotion from headless', async () => {
  let shutdowns = 0;
  const lc = new HostLifecycle('headless', {
    graceMs: 50,
    onIdleShutdown: () => { shutdowns++; },
  });

  lc.armInitialHeadlessIdle();
  assert.equal(lc.state().graceActive, true);

  // User clicks Ned shortcut -> promotes to pinned tray mode and cancels idle timer
  lc.promoteToTray();
  assert.equal(lc.state().mode, 'tray');
  assert.equal(lc.state().pinned, true);
  assert.equal(lc.state().graceActive, false);
  assert.equal(lc.canStopImmediately().ok, true);

  await new Promise(r => setTimeout(r, 80));
  assert.equal(shutdowns, 0);

  // Clients connect and later disconnect -> pinned tray host remains resident (no idle shutdown)
  lc.onCliPeersChanged(2);
  assert.equal(lc.canStopImmediately().ok, false);
  lc.onCliPeersChanged(0);
  assert.equal(lc.state().graceActive, false);
  assert.equal(lc.canStopImmediately().ok, true);

  await new Promise(r => setTimeout(r, 80));
  assert.equal(shutdowns, 0);
  lc.dispose();
});
