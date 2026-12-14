import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createConnection } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ApiTools, isIntranetIp, isLoopbackIp } from '../distribution/api-tools';
import { HostTools, isHighRiskShellCommand } from '../distribution/host-tools';
import { AgentOwner } from '../distribution/ned/owner';
import { Peer } from '../distribution/ned/rpc';
import { Redactor } from '../src/main/config';
import { ProjectFiles } from '../src/main/files';
import { SessionMemoryManager } from '../src/main/session-memory';
import type { KnowledgeService } from '../src/main/openviking';

test('0.4.4-rebuild1 P1: api_contract_test blocks reserved internal ports across all loopback notations, rejects public/metadata IPs, and requires explicit approval for real-server mutating methods', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ned-044-api-'));
  const root = path.join(dir, 'root');
  const project = path.join(dir, 'project');
  await mkdir(root, { recursive: true });
  await mkdir(project, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  const spec = JSON.stringify({
    openapi: '3.0.3',
    paths: {
      '/items': {
        get: { responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object' } } } } } },
        post: {
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } },
          responses: { 201: { description: 'created', content: { 'application/json': { schema: { type: 'object' } } } } },
        },
      },
    },
  });
  await writeFile(path.join(project, 'openapi.json'), spec);

  let serverHits = 0;
  const realServer = http.createServer((req, res) => {
    serverHits++;
    res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise<void>(resolve => realServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    realServer.closeAllConnections();
    await new Promise<void>(resolve => realServer.close(() => resolve()));
  });
  const port = (realServer.address() as { port: number }).port;

  // IP classifiers cover IPv4 loopback, 0.0.0.0, IPv6 ::1/::, IPv4-mapped dotted & hex forms, and RFC1918/ULA only.
  assert.equal(isLoopbackIp('127.0.0.2'), true);
  assert.equal(isLoopbackIp('0.0.0.0'), true);
  assert.equal(isLoopbackIp('::1'), true);
  assert.equal(isLoopbackIp('::'), true);
  assert.equal(isLoopbackIp('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackIp('::ffff:7f00:1'), true);
  assert.equal(isIntranetIp('10.20.30.40'), true);
  assert.equal(isIntranetIp('192.168.1.10'), true);
  assert.equal(isIntranetIp('fc00::1'), true);
  assert.equal(isIntranetIp('169.254.169.254'), false);
  assert.equal(isIntranetIp('93.184.216.34'), false);

  let approveCount = 0;
  let explicitCount = 0;
  let allowExplicit = false;
  const reserved = new Set<number>([port]);
  const api = new ApiTools(root, {
    approve: async () => { approveCount++; return true; },
    approveExplicit: async () => { explicitCount++; return allowExplicit; },
    reservedPorts: () => [...reserved],
    resolveHost: async hostname => {
      if (hostname === 'loopback-alias.internal') return [{ address: '127.0.0.1', family: 4 }];
      if (hostname === 'public.example.com') return [{ address: '93.184.216.34', family: 4 }];
      if (hostname === 'metadata.internal') return [{ address: '169.254.169.254', family: 4 }];
      const bare = hostname.replace(/^\[|\]$/g, '');
      return [{ address: bare, family: bare.includes(':') ? 6 : 4 }];
    },
  });
  t.after(() => api.close());

  // Reserved port must be blocked across EVERY loopback notation including 127.0.0.2, 0.0.0.0, ::1, ::, ::ffff:127.0.0.1, and DNS aliases.
  for (const url of [
    `http://127.0.0.1:${port}`,
    `http://127.0.0.2:${port}`,
    `http://0.0.0.0:${port}`,
    `http://[::1]:${port}`,
    `http://[::]:${port}`,
    `http://[::ffff:127.0.0.1]:${port}`,
    `http://loopback-alias.internal:${port}`,
  ]) {
    await assert.rejects(api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: url, methods: ['GET'] }), /내부 서비스/);
  }
  assert.equal(serverHits, 0);

  // Public internet and cloud metadata IPs must be rejected outright.
  await assert.rejects(api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: 'https://public.example.com', methods: ['GET'] }), /사내 사설 IP/);
  await assert.rejects(api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: 'http://metadata.internal', methods: ['GET'] }), /사내 사설 IP/);

  // Once the port is not reserved, GET uses normal host approval while POST against a real non-mock server MUST require approveExplicit.
  reserved.clear();
  const getReport = await api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: `http://127.0.0.1:${port}`, methods: ['GET'] });
  assert.equal(getReport.status, 'passed');
  assert.equal(approveCount, 1);
  assert.equal(explicitCount, 0);

  await assert.rejects(
    api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: `http://127.0.0.1:${port}`, methods: ['POST'] }),
    /취소/,
  );
  assert.equal(explicitCount, 1);
  assert.equal(serverHits, 1);

  allowExplicit = true;
  const postReport = await api.contractTest('ses', project, { specPath: 'openapi.json', baseUrl: `http://127.0.0.1:${port}`, methods: ['POST'] });
  assert.equal(postReport.status, 'passed');
  assert.equal(explicitCount, 2);
  assert.equal(serverHits, 2);
});

test('0.4.4-rebuild1 P1: high-risk shell guard catches reg import/restore/load, sensitive Run keys, PowerShell -e//e, and Start-Process -Verb:RunAs while allowing safe queries', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ned-044-shell-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = new ProjectFiles(dir);

  for (const [shell, command] of [
    ['cmd', 'reg import evil.reg'],
    ['cmd', 'reg restore HKCU\\Software\\Test backup.hiv'],
    ['cmd', 'reg load HKU\\Temp C:\\temp\\ntuser.dat'],
    ['cmd', 'reg unload HKU\\Temp'],
    ['cmd', 'reg add HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run /v Updater /d evil.exe'],
    ['powershell', 'powershell -e aQBlAHgA'],
    ['powershell', 'powershell -e:aQBlAHgA'],
    ['powershell', 'powershell /e aQBlAHgA'],
    ['powershell', 'pwsh -e aQBlAHgA'],
    ['powershell', 'powershell /ec aQBlAHgA'],
    ['powershell', 'Start-Process powershell -Verb:RunAs'],
    ['powershell', 'Start-Process powershell -v RunAs'],
  ] as const) {
    assert.equal(await isHighRiskShellCommand(files, shell, command), true, `expected high-risk: ${command}`);
  }

  for (const [shell, command] of [
    ['cmd', 'reg query HKLM\\SOFTWARE\\Microsoft\\VisualStudio'],
    ['cmd', 'reg export HKCU\\Software\\App out.reg'],
    ['powershell', 'powershell -ExecutionPolicy Bypass -File scripts\\build.ps1'],
    ['powershell', 'powershell -ep Bypass -c "Write-Output ok"'],
    ['powershell', 'Invoke-WebRequest http://127.0.0.1:8000/health'],
  ] as const) {
    assert.equal(await isHighRiskShellCommand(files, shell, command), false, `expected safe: ${command}`);
  }
});

test('0.4.4-rebuild1 P2: pendingCommit recovery fails closed when archive lookup returns 404 not_found', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-044-mem404-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ovDir = path.join(root, 'openviking');
  await mkdir(ovDir, { recursive: true });
  await writeFile(path.join(ovDir, 'memory-sync.json'), JSON.stringify({
    schemaVersion: 1,
    sessions: {
      s1: {
        ovSessionId: 'ned-s1',
        syncedIds: ['u1', 'a1'],
        uncommittedTurns: 2,
        pendingCommit: { commits: 0, messages: 2, instance: 'inst-old' },
      },
    },
  }));

  const knowledge: KnowledgeService = {
    state: () => ({ status: 'ready', indexedFiles: 0 }),
    isReady: () => true,
    configure: async () => {}, search: async () => '{}', read: async () => '{}', index: async () => '', close: async () => {},
    ensureMemorySession: async () => {},
    appendSessionMessages: async () => {},
    commitMemorySession: async () => ({ skipped: true }),
    getMemoryProgress: async () => ({ commits: 1, messages: 0, instance: 'inst-new' }),
    getMemoryArchive: async () => ({ status: 'not_found' }),
  };

  const manager = new SessionMemoryManager({
    root,
    policy: { enabled: true, autoRecall: false, commitEveryTurns: 6 },
    knowledge: () => knowledge,
    fetchSessionInfo: async () => ({}),
    fetchSessionMessages: async () => [],
  });
  await manager.flushPendingCommits();
  await manager.close();

  const persisted = JSON.parse(await readFile(path.join(ovDir, 'memory-sync.json'), 'utf8')).sessions.s1;
  assert.deepEqual(persisted.pendingCommit, { commits: 0, messages: 2, instance: 'inst-old' });
  assert.equal(persisted.uncommittedTurns, 2);
  assert.equal(persisted.archiveRecoveries, undefined);
  const status = JSON.parse(await readFile(path.join(ovDir, 'memory-status.json'), 'utf8'));
  assert.equal(status.commitsScheduled, 0);
  assert.equal(status.lastErrorCode, 'OV_MEMORY_COMMIT_UNCONFIRMED');
});

test('0.4.4-rebuild1 P2: concurrent AgentOwner bind allows only one editor peer to own a session', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-044-owner-'));
  const project = path.join(root, 'proj');
  await mkdir(project, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  let releaseActivate!: () => void;
  const activateGate = new Promise<void>(resolve => { releaseActivate = resolve; });
  let activateEntered = 0;
  const turnTexts: string[] = [];
  const fakeRuntime = {
    permissionStatus: () => ({ mode: 'ask', revision: 0 }),
    onPermissionChange: () => () => {},
    userMcp: { onChange: () => () => {}, commands: () => [], prepare: async () => ({}), finish: () => {} },
    canonicalProject: async (p: string) => p,
    authorizeProject: async () => {},
    sessionBindingFor: async () => ({ project, mode: 'build' as const }),
    activateEditScope: async () => { activateEntered++; await activateGate; },
    onSessionActivated: () => {},
    setTurnText: async (_s: string, text: string) => { turnTexts.push(text); },
    onSessionDisconnected: () => {},
    interruptSession: async () => {},
  };

  const owner = new AgentOwner(root, fakeRuntime as any, { url: 'http://127.0.0.1:1', password: 'pw' }, async () => true);
  const descPath = await owner.start();
  t.after(() => owner.close());
  const desc = JSON.parse(await readFile(descPath, 'utf8'));

  const connectPeer = async () => {
    const socket = createConnection(desc.socket);
    await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
    const peer = new Peer(socket, async () => ({}));
    t.after(() => peer.close());
    await peer.call('hello', { token: desc.token });
    await peer.call('authorize', { cwd: project });
    return peer;
  };

  const peerA = await connectPeer();
  const peerB = await connectPeer();

  const settle = <T>(p: Promise<T>) => p.then(
    value => ({ status: 'fulfilled' as const, value }),
    reason => ({ status: 'rejected' as const, reason }),
  );
  const bindA = settle(peerA.call('bind', { session: 'ses-race' }));
  const bindB = settle(peerB.call('bind', { session: 'ses-race' }));
  await new Promise(resolve => setTimeout(resolve, 40));
  releaseActivate();

  const results = await Promise.all([bindA, bindB]);
  const fulfilled = results.filter(r => r.status === 'fulfilled');
  const rejected = results.filter((r): r is { status: 'rejected'; reason: any } => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason?.message ?? String(rejected[0].reason), /다른 (?:편집기|클라이언트)에서 사용 중인 세션/);
  assert.equal(activateEntered, 1);

  const winner = results[0].status === 'fulfilled' ? peerA : peerB;
  const loser = results[0].status === 'fulfilled' ? peerB : peerA;
  await winner.call('turn/text', { session: 'ses-race', text: 'from-winner' });
  await assert.rejects(loser.call('turn/text', { session: 'ses-race', text: 'from-loser' }), /Session not attached/);
  assert.deepEqual(turnTexts, ['from-winner']);
});

test('0.4.4-rebuild1 P2: waiting for diagram_generate approval in project A does not block propose_edit in project B', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ned-044-queue-'));
  const root = path.join(dir, 'root');
  const projA = path.join(dir, 'projA');
  const projB = path.join(dir, 'projB');
  await mkdir(root, { recursive: true });
  await mkdir(projA, { recursive: true });
  await mkdir(projB, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  let releaseDiagramApproval!: () => void;
  const diagramApprovalGate = new Promise<boolean>(resolve => { releaseDiagramApproval = () => resolve(true); });
  let diagramPrompted = false;
  let editPrompted = false;

  const host = new HostTools(root, '', {
    project: async session => (session === 'sesA' ? projA : projB),
    approve: async title => {
      if (title.includes('다이어그램')) {
        diagramPrompted = true;
        return diagramApprovalGate;
      }
      return true;
    },
    approveEdit: async () => {
      editPrompted = true;
      return { approved: true, autoApproveRequest: false };
    },
    redactor: new Redactor(),
    knowledge: () => undefined,
  });
  t.after(() => host.close());

  const diagramPromise = host.call('diagram_generate', {
    format: 'drawio',
    outputPath: 'arch.drawio',
    source: 'flowchart LR\nA-->B',
  }, 'sesA');

  // Wait until Project A's diagram_generate is actively waiting for user approval.
  for (let i = 0; i < 40 && !diagramPrompted; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(diagramPrompted, true);

  // Project B's propose_edit must enter approval and finish WITHOUT waiting for Project A's diagram approval.
  const editRes = await Promise.race([
    host.call('propose_edit', { path: 'hello.txt', content: 'from project B\n' }, 'sesB'),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Project B edit blocked by Project A diagram approval')), 3000)),
  ]);
  assert.equal(editPrompted, true);
  assert.equal(JSON.parse(editRes).status, 'applied');
  assert.equal(await readFile(path.join(projB, 'hello.txt'), 'utf8'), 'from project B\n');

  releaseDiagramApproval();
  const diagramRes = JSON.parse(await diagramPromise);
  assert.equal(diagramRes.status, 'written');
  assert.equal(await readFile(path.join(projA, 'arch.drawio'), 'utf8').then(s => s.includes('<mxfile')), true);
});
