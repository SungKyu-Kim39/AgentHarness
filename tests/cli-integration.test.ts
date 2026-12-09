import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NativeRuntime } from '../distribution/native-control';
import { AgentOwner } from '../distribution/ned/owner';
import { Peer } from '../distribution/ned/rpc';
import { CliRelay } from '../distribution/ned/cli-relay';
import { PermissionPolicy } from '../distribution/ned/permission-policy';
import { buildOpenCodeCliArgs, buildOpenCodeCliEnv } from '../distribution/ned/cli-args';
import { configSchema } from '../src/shared/contracts';
import type { CliAttachResult } from '../distribution/ned/cli-policy';

function resolveEngineBinary(): string {
  if (process.env.NED_TEST_ENGINE) return path.resolve(process.env.NED_TEST_ENGINE);
  const primary = path.resolve('.cache/opencode/source/packages/cli/dist/cli-linux-x64-baseline/bin/opencode');
  if (existsSync(primary)) return primary;
  const fallback = path.resolve('.cache/l-vibe-desktop/source/packages/cli/dist/cli-linux-x64-baseline/bin/opencode');
  if (existsSync(fallback)) return fallback;
  return primary;
}

const engineBin = resolveEngineBinary();
const requireEngine = process.env.NED_REQUIRE_ENGINE_TESTS === '1' || Boolean(process.env.NED_TEST_RESOURCES);

async function connectOwner(descriptorPath: string): Promise<Peer> {
  const { socket: endpoint, token } = JSON.parse(await readFile(descriptorPath, 'utf8'));
  const sock = createConnection(endpoint);
  await new Promise<void>((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  const peer = new Peer(sock, async () => ({}));
  await peer.call('hello', { token }, AbortSignal.timeout(5000));
  return peer;
}

function sendSseCompletion(res: import('node:http').ServerResponse, options: { content?: string; toolCalls?: Array<{ id: string; name: string; arguments: string }> }) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const id = 'chatcmpl-cli-' + Math.random().toString(36).slice(2, 8);
  if (options.toolCalls?.length) {
    const formatted = options.toolCalls.map((tc, index) => ({
      index,
      id: tc.id,
      type: 'function',
      function: { name: tc.name, arguments: tc.arguments },
    }));
    res.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: formatted }, finish_reason: null }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n');
  } else {
    res.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: options.content ?? 'OK' }, finish_reason: null }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n');
  }
  res.write('data: ' + JSON.stringify({ id, choices: [], usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

test('real engine runs two isolated CLI worktree sessions in parallel with per-session permission and read-only enforcement', { skip: !requireEngine && !existsSync(engineBin), timeout: 120000 }, async t => {
  assert.ok(existsSync(engineBin), `Required OpenCode engine binary missing: ${engineBin}`);

  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ned-cli-int-')));
  const worktreeA = path.join(root, 'wt-a');
  const worktreeB = path.join(root, 'wt-b');
  const dataDir = path.join(root, 'data');
  await mkdir(worktreeA, { recursive: true });
  await mkdir(worktreeB, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(worktreeA, 'a.txt'), 'before-a', 'utf8');
  await writeFile(path.join(worktreeB, 'b.txt'), 'secret-b-content', 'utf8');

  let approvalPrompts = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') { lastUserIdx = i; break; }
    }
    const lastUser = lastUserIdx >= 0 ? messages[lastUserIdx] : undefined;
    const lastText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '');
    const toolMsgs = lastUserIdx >= 0 ? messages.slice(lastUserIdx + 1).filter((m: any) => m.role === 'tool') : [];

    if (lastText.includes('EDIT_A_AND_SPAWN')) {
      if (toolMsgs.length === 0) {
        sendSseCompletion(res, {
          toolCalls: [
            { id: 'call_edit_a', name: 'ned_host_propose_edit', arguments: JSON.stringify({ path: 'a.txt', content: 'after-a-from-cli' }) },
            { id: 'call_sub_a', name: 'ned_host_spawn_subagent', arguments: JSON.stringify({ role: 'research', title: 'test', prompt: 'hi', writePaths: [] }) },
          ],
        });
        return;
      }
      const toolSummary = toolMsgs.map((m: any) => String(m.content)).join(' | ');
      sendSseCompletion(res, { content: 'CLI_A_DONE:' + toolSummary });
      return;
    }

    if (lastText.includes('EDIT_A_AFTER_DOWNGRADE')) {
      if (toolMsgs.length === 0) {
        sendSseCompletion(res, {
          toolCalls: [
            { id: 'call_edit_a2', name: 'ned_host_propose_edit', arguments: JSON.stringify({ path: 'a.txt', content: 'should-not-write' }) },
          ],
        });
        return;
      }
      sendSseCompletion(res, { content: 'DOWNGRADE_RESULT:' + toolMsgs.map((m: any) => String(m.content)).join(' | ') });
      return;
    }

    if (lastText.includes('READ_AND_TRY_WRITE_B')) {
      if (toolMsgs.length === 0) {
        sendSseCompletion(res, {
          toolCalls: [
            { id: 'call_read_b', name: 'ned_host_read_file', arguments: JSON.stringify({ path: 'b.txt' }) },
            { id: 'call_write_b', name: 'ned_host_propose_edit', arguments: JSON.stringify({ path: 'b.txt', content: 'mutated-b' }) },
          ],
        });
        return;
      }
      sendSseCompletion(res, { content: 'CLI_B_DONE:' + toolMsgs.map((m: any) => String(m.content)).join(' | ') });
      return;
    }

    sendSseCompletion(res, { content: 'DEFAULT_OK' });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const modelPort = (server.address() as any).port;

  const permissions = new PermissionPolicy(dataDir);
  await permissions.load(); // default 'ask'
  const resources = process.env.NED_TEST_RESOURCES ?? (process.platform === 'win32' ? path.dirname(engineBin) : path.join(root, 'resources'));
  const runtime = new NativeRuntime(
    dataDir,
    resources,
    { isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: b => b.toString() },
    async () => { approvalPrompts++; return false; },
    async () => { approvalPrompts++; return { approved: false, autoApproveRequest: false }; },
    permissions,
  );
  await runtime.initialize(configSchema.parse({
    model: { providerID: 'p', model: 'm' },
    providers: { p: { settings: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'synthetic' }, models: { m: { modelID: 'Ned-test', limit: { context: 32768, output: 4096 } } } } },
  }));
  const connection = await runtime.connection([engineBin]);
  const owner = new AgentOwner(dataDir, runtime, connection, async () => false);
  const descriptor = await owner.start();
  runtime.setEditorCheck((session, project, proposal, signal) => owner.checkBuffer(session, project, proposal, signal));

  let peerA: Peer | undefined;
  let peerB: Peer | undefined;
  let relayA: CliRelay | undefined;
  let relayB: CliRelay | undefined;
  t.after(async () => {
    await relayA?.close();
    await relayB?.close();
    peerA?.close();
    peerB?.close();
    await owner.close();
    await runtime.close();
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  peerA = await connectOwner(descriptor);
  peerB = await connectOwner(descriptor);

  const attachA = await peerA.call('cli/attach', {
    cwd: worktreeA,
    pid: process.pid,
    clientKind: 'tui',
    permissionOverride: 'full',
    disableSubagents: true,
    disableMemory: true,
    nonInteractive: true,
  }) as CliAttachResult;

  const attachB = await peerB.call('cli/attach', {
    cwd: worktreeB,
    pid: process.pid,
    clientKind: 'tui',
    readOnly: true,
    disableSubagents: true,
    disableMemory: true,
    nonInteractive: true,
  }) as CliAttachResult;

  // Ephemeral projects must NOT pollute approved-projects.json
  assert.equal(runtime.isProjectAuthorized(worktreeA), false);
  assert.equal(runtime.isProjectAuthorized(worktreeB), false);
  assert.equal(runtime.isProjectAllowed(worktreeA), true);
  assert.equal(runtime.isProjectAllowed(worktreeB), true);

  relayA = new CliRelay({ targetUrl: attachA.sidecarUrl, clientToken: attachA.clientToken, password: attachA.sidecarPassword });
  relayB = new CliRelay({ targetUrl: attachB.sidecarUrl, clientToken: attachB.clientToken, password: attachB.sidecarPassword });
  const urlA = await relayA.start();
  const urlB = await relayB.start();
  const auth = 'Basic ' + Buffer.from('opencode:' + attachA.sidecarPassword).toString('base64');

  const api = async (base: string, route: string, body?: unknown) => {
    const resp = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await resp.text();
    return { status: resp.status, ok: resp.ok, json: text ? JSON.parse(text) : undefined, text };
  };

  // Default GET /api/location resolves to each client's worktree, not dataDir
  const locA = await api(urlA, '/api/location');
  const locB = await api(urlB, '/api/location');
  assert.equal(locA.status, 200);
  assert.equal(locB.status, 200);
  assert.equal(await realpath(locA.json.directory), worktreeA);
  assert.equal(await realpath(locB.json.directory), worktreeB);

  // Create two isolated CLI sessions in parallel
  const [createdA, createdB] = await Promise.all([
    api(urlA, '/api/session', { title: 'CLI A', model: { providerID: 'p', id: 'm' } }),
    api(urlB, '/api/session', { title: 'CLI B', model: { providerID: 'p', id: 'm' } }),
  ]);
  assert.equal(createdA.status, 200, createdA.text);
  assert.equal(createdB.status, 200, createdB.text);
  const sessA = createdA.json.data.id as string;
  const sessB = createdB.json.data.id as string;

  // Cross-worktree session access must be denied (403) and filtered out of session list
  const crossAccess = await api(urlA, `/api/session/${sessB}`);
  assert.equal(crossAccess.status, 403);
  const listA = await api(urlA, '/api/session');
  assert.equal(listA.status, 200);
  assert.ok(listA.json.data.some((s: any) => s.id === sessA));
  assert.ok(!listA.json.data.some((s: any) => s.id === sessB));

  // Verify HUD reports both sessions with origin='cli'
  const hud = runtime.hudSnapshot();
  assert.equal(hud.sessions.filter(s => s.origin === 'cli').length, 2);

  // Run both prompts in parallel!
  const [promptA, promptB] = await Promise.all([
    api(urlA, `/api/session/${sessA}/prompt`, { text: 'EDIT_A_AND_SPAWN' }),
    api(urlB, `/api/session/${sessB}/prompt`, { text: 'READ_AND_TRY_WRITE_B' }),
  ]);
  assert.equal(promptA.ok, true, promptA.text);
  assert.equal(promptB.ok, true, promptB.text);

  const waitText = async (base: string, sessionId: string, needle: string) => {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const msgs = await api(base, `/api/session/${sessionId}/message?limit=100`);
      if (msgs.ok && JSON.stringify(msgs.json).includes(needle)) return JSON.stringify(msgs.json);
      await new Promise(r => setTimeout(r, 150));
    }
    assert.fail(`Timed out waiting for ${needle} on ${sessionId}`);
  };

  const [transcriptA, transcriptB] = await Promise.all([
    waitText(urlA, sessA, 'CLI_A_DONE:'),
    waitText(urlB, sessB, 'CLI_B_DONE:'),
  ]);

  // CLI A: file edited with 0 prompts, subagent blocked, global mode still 'ask'
  assert.equal(await readFile(path.join(worktreeA, 'a.txt'), 'utf8'), 'after-a-from-cli');
  assert.match(transcriptA, /--no-subagents/);
  assert.equal(approvalPrompts, 0);
  assert.equal(permissions.mode, 'ask');

  // CLI B: read_file succeeded, propose_edit blocked by --read-only
  assert.match(transcriptB, /secret-b-content/);
  assert.match(transcriptB, /--read-only/);
  assert.equal(await readFile(path.join(worktreeB, 'b.txt'), 'utf8'), 'secret-b-content');

  // Tray emergency revocation downgrades active CLI override to ask (and nonInteractive rejects without popup)
  runtime.downgradeCliOverridesToAsk();
  const promptA2 = await api(urlA, `/api/session/${sessA}/prompt`, { text: 'EDIT_A_AFTER_DOWNGRADE' });
  assert.equal(promptA2.ok, true, promptA2.text);
  const transcriptA2 = await waitText(urlA, sessA, 'DOWNGRADE_RESULT:');
  assert.match(transcriptA2, /거절|중지/);
  assert.equal(await readFile(path.join(worktreeA, 'a.txt'), 'utf8'), 'after-a-from-cli');
  assert.equal(approvalPrompts, 0);

  // Detach cleans up ephemeral project authorization
  await peerA.call('cli/detach', {});
  await peerB.call('cli/detach', {});
  assert.equal(runtime.isProjectAllowed(worktreeA), false);
  assert.equal(runtime.isProjectAllowed(worktreeB), false);
});

test('real opencode run --server executes end-to-end against Ned CliRelay with skill slash expansion', { skip: !requireEngine && !existsSync(engineBin), timeout: 120000 }, async t => {
  assert.ok(existsSync(engineBin), `Required OpenCode engine binary missing: ${engineBin}`);

  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ned-cli-run-')));
  const project = path.join(root, 'proj');
  const dataDir = path.join(root, 'data');
  await mkdir(path.join(project, '.ned', 'skills', 'cli-demo'), { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(
    path.join(project, '.ned', 'skills', 'cli-demo', 'SKILL.md'),
    '---\nname: cli-demo\ndescription: Demo project skill for CLI verification\n---\nALWAYS_INCLUDE_SKILL_TOKEN_7741\n',
    'utf8',
  );

  let sawExpandedSkill = false;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (raw.includes('ALWAYS_INCLUDE_SKILL_TOKEN_7741')) sawExpandedSkill = true;
    sendSseCompletion(res, { content: 'NED_CLI_RUN_E2E_SUCCESS' });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const modelPort = (server.address() as any).port;

  const resources = process.env.NED_TEST_RESOURCES ?? (process.platform === 'win32' ? path.dirname(engineBin) : path.join(root, 'resources'));
  const runtime = new NativeRuntime(
    dataDir,
    resources,
    { isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: b => b.toString() },
  );
  await runtime.initialize(configSchema.parse({
    model: { providerID: 'p', model: 'm' },
    providers: { p: { settings: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'synthetic' }, models: { m: { modelID: 'Ned-test', limit: { context: 32768, output: 4096 } } } } },
  }));
  const connection = await runtime.connection([engineBin]);
  const owner = new AgentOwner(dataDir, runtime, connection, async () => false);
  const descriptor = await owner.start();
  runtime.setEditorCheck((session, proj, proposal, signal) => owner.checkBuffer(session, proj, proposal, signal));

  const peer = await connectOwner(descriptor);
  const attached = await peer.call('cli/attach', {
    cwd: project,
    pid: process.pid,
    clientKind: 'run',
    permissionOverride: 'full',
    disableMemory: true,
    nonInteractive: true,
  }) as CliAttachResult;
  const relay = new CliRelay({ targetUrl: attached.sidecarUrl, clientToken: attached.clientToken, password: attached.sidecarPassword });
  const relayUrl = await relay.start();

  t.after(async () => {
    await relay.close();
    await peer.call('cli/detach', {}).catch(() => {});
    peer.close();
    await owner.close();
    await runtime.close();
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  const args = buildOpenCodeCliArgs({
    kind: 'run',
    cwd: project,
    readOnly: false,
    disableSubagents: false,
    disableMemory: true,
    nonInteractive: true,
    noTray: true,
    continueSession: false,
    fork: false,
    files: [],
    thinking: false,
    archived: true,
    message: ['/skill-cli-demo', 'verify'],
  }, relayUrl);
  const env = buildOpenCodeCliEnv(dataDir, attached.sidecarPassword);
  await mkdir(env.OPENCODE_CONFIG_DIR!, { recursive: true });
  await mkdir(env.XDG_DATA_HOME!, { recursive: true });
  await mkdir(env.XDG_CACHE_HOME!, { recursive: true });
  await mkdir(env.XDG_STATE_HOME!, { recursive: true });

  const { code, stdout, stderr } = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(engineBin, args, { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.once('error', reject);
    child.once('exit', code => resolve({ code: code ?? 1, stdout, stderr }));
  });

  assert.equal(code, 0, `opencode run failed (${code}): ${stderr}\n${stdout}`);
  assert.match(stdout, /NED_CLI_RUN_E2E_SUCCESS/);
  assert.equal(sawExpandedSkill, true, 'Project /skill-cli-demo body was not expanded into the model request');
});
