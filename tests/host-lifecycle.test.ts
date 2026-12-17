import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HostLifecycle } from '../distribution/ned/host-lifecycle';
import { AgentOwner } from '../distribution/ned/owner';
import { Peer } from '../distribution/ned/rpc';
import type { CliClientContext } from '../distribution/ned/cli-policy';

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

test('AgentOwner transfers ACP lease handoff to agent peer, rejects duplicate claim, and expires unclaimed leases', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-acp-handoff-'));
  const clientsById = new Map<string, CliClientContext>();
  const clientsByToken = new Map<string, CliClientContext>();
  const peerCounts: number[] = [];

  const mockRuntime = {
    canonicalProject: async (dir: string) => path.resolve(dir),
    permissionStatus: () => ({ mode: 'ask', revision: 0 }),
    onPermissionChange: () => () => {},
    userMcp: { onChange: () => () => {} },
    registerCliClient: (ctx: CliClientContext) => {
      clientsById.set(ctx.clientId, ctx);
      clientsByToken.set(ctx.clientToken, ctx);
    },
    unregisterCliClient: (clientId: string) => {
      const ctx = clientsById.get(clientId);
      if (ctx) clientsByToken.delete(ctx.clientToken);
      clientsById.delete(clientId);
    },
    getCliClientByToken: (token: string) => clientsByToken.get(token),
    onSessionDisconnected: () => {},
    interruptSession: async () => {},
  } as any;

  const owner = new AgentOwner(
    root,
    mockRuntime,
    { url: 'http://127.0.0.1:1', password: 'pw' },
    async () => false,
    {
      acpHandoffTimeoutMs: 120,
      onCliPeersChange: count => peerCounts.push(count),
    },
  );
  const descriptorPath = await owner.start();
  const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));

  const openPeer = async (cliToken?: string) => {
    const sock = createConnection(descriptor.socket);
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', resolve);
      sock.once('error', reject);
    });
    const peer = new Peer(sock, async () => ({}));
    await peer.call('hello', { token: descriptor.token, ...(cliToken ? { cliToken } : {}) }, AbortSignal.timeout(5000));
    return peer;
  };

  t.after(async () => {
    await owner.close();
    await new Promise(r => setTimeout(r, 150));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  });

  // 1) Normal handoff: helper attaches with handoff=true and closes immediately; lease stays alive for agent.cjs
  const helperPeer = await openPeer();
  const attached = await helperPeer.call('cli/attach', {
    cwd: root,
    pid: process.pid,
    clientKind: 'acp',
    handoff: true,
  }, AbortSignal.timeout(5000));
  assert.equal(owner.cliPeerCount(), 1);
  helperPeer.close();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(owner.cliPeerCount(), 1, 'Lease must survive prepare helper exit until agent claims it');

  // Agent claims the handoff token
  const agentPeer = await openPeer(attached.clientToken);
  assert.equal(owner.cliPeerCount(), 1);

  // Duplicate claim with the same token must fail closed
  await assert.rejects(openPeer(attached.clientToken), /already claimed|closed|Unauthorized|Invalid/i);

  // Wait beyond acpHandoffTimeoutMs: claimed lease must NOT expire
  await new Promise(r => setTimeout(r, 180));
  assert.equal(owner.cliPeerCount(), 1, 'Claimed ACP lease must not expire on handoff timer');

  // When agent disconnects, lease detaches cleanly -> cliPeerCount drops to 0
  agentPeer.close();
  for (let i = 0; i < 30 && owner.cliPeerCount() !== 0; i++) {
    await new Promise(r => setTimeout(r, 20));
  }
  assert.equal(owner.cliPeerCount(), 0);
  assert.equal(clientsById.size, 0);

  // 2) Unclaimed handoff: if agent never connects (e.g. spawn failure), lease expires automatically
  const helperPeer2 = await openPeer();
  await helperPeer2.call('cli/attach', {
    cwd: root,
    pid: process.pid,
    clientKind: 'acp',
    handoff: true,
  }, AbortSignal.timeout(5000));
  helperPeer2.close();
  assert.equal(owner.cliPeerCount(), 1);

  for (let i = 0; i < 30 && owner.cliPeerCount() !== 0; i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(owner.cliPeerCount(), 0, 'Unclaimed handoff lease must expire automatically');
  assert.equal(clientsById.size, 0);
  assert.ok(peerCounts.includes(1) && peerCounts.at(-1) === 0);
});
