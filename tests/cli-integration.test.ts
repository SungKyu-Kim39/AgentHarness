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

test('Orca model discovery works via both ned models and ned acp without GUI project prompts', { skip: !requireEngine && !existsSync(engineBin), timeout: 120000 }, async t => {
  assert.ok(existsSync(engineBin), `Required OpenCode engine binary missing: ${engineBin}`);

  const cliScript = process.env.NED_TEST_RESOURCES
    ? path.join(process.env.NED_TEST_RESOURCES, 'ned', 'cli.cjs')
    : path.resolve('.cache/ned/app/cli.cjs');
  const agentScript = process.env.NED_TEST_RESOURCES
    ? path.join(process.env.NED_TEST_RESOURCES, 'ned', 'agent.cjs')
    : path.resolve('.cache/ned/app/agent.cjs');
  assert.ok(existsSync(cliScript), `Built CLI entrypoint missing (run scripts/ned-build.mjs first): ${cliScript}`);
  assert.ok(existsSync(agentScript), `Built ACP agent entrypoint missing (run scripts/ned-build.mjs first): ${agentScript}`);

  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'ned-cli-orca-')));
  const project = path.join(root, 'orca-proj');
  const dataDir = path.join(root, 'data');
  await mkdir(project, { recursive: true });
  await mkdir(dataDir, { recursive: true });

  const orcaSkillsRoot = path.join(root, 'orca-agents-skills');
  await mkdir(path.join(orcaSkillsRoot, 'orchestration'), { recursive: true });
  await writeFile(
    path.join(orcaSkillsRoot, 'orchestration', 'SKILL.md'),
    '---\nname: orchestration\ndescription: Coordinate Orca workers and report results.\n---\nORCA_ORCHESTRATION_BODY_MARKER\n',
  );
  const prevOrcaSkillsRoot = process.env.NED_ORCA_SKILLS_ROOT;
  process.env.NED_ORCA_SKILLS_ROOT = orcaSkillsRoot;
  t.after(() => {
    if (prevOrcaSkillsRoot === undefined) delete process.env.NED_ORCA_SKILLS_ROOT;
    else process.env.NED_ORCA_SKILLS_ROOT = prevOrcaSkillsRoot;
  });

  await writeFile(path.join(project, 'orca-note.txt'), 'before-orca\n', 'utf8');

  const modelRequests: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf8');
    modelRequests.push(raw);
    const body = JSON.parse(raw);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') { lastUserIdx = i; break; }
    }
    const lastUser = lastUserIdx >= 0 ? messages[lastUserIdx] : undefined;
    const lastText = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '');
    const toolMsgs = lastUserIdx >= 0 ? messages.slice(lastUserIdx + 1).filter((m: any) => m.role === 'tool') : [];
    if (lastText.includes('ORCA_EDIT_TEST')) {
      if (toolMsgs.length === 0) {
        sendSseCompletion(res, {
          toolCalls: [{ id: 'call_orca_edit', name: 'ned_host_propose_edit', arguments: JSON.stringify({ path: 'orca-note.txt', content: 'after-orca\n' }) }],
        });
        return;
      }
      sendSseCompletion(res, { content: 'ORCA_EDIT_DONE:' + toolMsgs.map((m: any) => String(m.content)).join('|') });
      return;
    }
    sendSseCompletion(res, { content: 'ORCA_OK' });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const modelPort = (server.address() as any).port;

  let projectPrompts = 0;
  const resources = process.env.NED_TEST_RESOURCES ?? (process.platform === 'win32' ? path.dirname(engineBin) : path.join(root, 'resources'));
  const runtime = new NativeRuntime(
    dataDir,
    resources,
    { isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: b => b.toString() },
    async () => true,
  );
  await runtime.initialize(configSchema.parse({
    model: { providerID: 'intranet', model: 'qwen-main' },
    providers: {
      intranet: {
        settings: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'synthetic' },
        models: {
          'qwen-main': { modelID: 'Qwen-Main', limit: { context: 32768, output: 4096 } },
          'qwen-coder': { modelID: 'Qwen-Coder', limit: { context: 65536, output: 8192 } },
        },
      },
    },
  }));
  const connection = await runtime.connection([engineBin]);
  const owner = new AgentOwner(dataDir, runtime, connection, async () => {
    projectPrompts++;
    throw new Error('GUI selectProject must not be invoked for ned acp');
  });
  await owner.start();
  runtime.setEditorCheck((session, proj, proposal, signal) => owner.checkBuffer(session, proj, proposal, signal));

  let helper: ReturnType<typeof spawn> | undefined;
  let agent: ReturnType<typeof spawn> | undefined;
  let zedHelper: ReturnType<typeof spawn> | undefined;
  let zedAgent: ReturnType<typeof spawn> | undefined;
  t.after(async () => {
    zedAgent?.kill();
    zedHelper?.kill();
    agent?.kill();
    helper?.kill();
    await owner.close();
    await runtime.close();
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NED_DATA_ROOT: dataDir,
    NED_HOST_EXECUTABLE: process.execPath,
    NED_AGENT_SCRIPT: agentScript,
  };

  // 0) Version probe: normal shell gets "Ned 0.5.x", Orca ACP/compat probes get pinned OpenCode engine version ("2.4.4")
  const runPrepare = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [cliScript, '--internal-prepare', ...args], {
        cwd: project,
        env: { ...baseEnv, ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', d => { stdout += d.toString(); });
      child.stderr.on('data', d => { stderr += d.toString(); });
      child.once('error', reject);
      child.once('exit', code => resolve({ code: code ?? 1, stdout, stderr }));
    });

  const normalVer = await runPrepare(['--version']);
  assert.equal(normalVer.code, 0, normalVer.stderr);
  const normalVerSpec = JSON.parse(normalVer.stdout.split(/\r?\n/).find(l => l.startsWith('NED_CLI_SPEC:'))!.slice('NED_CLI_SPEC:'.length));
  assert.match(String(normalVerSpec.stdout ?? '').trim(), /^Ned 0\.[56]\./);

  const orcaAcpVer = await runPrepare(['--version'], { OPENCODE_CLIENT: 'acp', OPENCODE_ENABLE_QUESTION_TOOL: 'false' });
  assert.equal(orcaAcpVer.code, 0, orcaAcpVer.stderr);
  const orcaAcpVerSpec = JSON.parse(orcaAcpVer.stdout.split(/\r?\n/).find(l => l.startsWith('NED_CLI_SPEC:'))!.slice('NED_CLI_SPEC:'.length));
  assert.match(String(orcaAcpVerSpec.stdout ?? '').trim(), /^2\.\d+\.\d+$/);

  const orcaCompatVer = await runPrepare(['--version'], { NED_OPENCODE_VERSION_COMPAT: '1' });
  assert.equal(orcaCompatVer.code, 0, orcaCompatVer.stderr);
  const orcaCompatVerSpec = JSON.parse(orcaCompatVer.stdout.split(/\r?\n/).find(l => l.startsWith('NED_CLI_SPEC:'))!.slice('NED_CLI_SPEC:'.length));
  assert.match(String(orcaCompatVerSpec.stdout ?? '').trim(), /^2\.\d+\.\d+$/);

  // 1) Terminal-mode Orca discovery: `ned models` via --internal-prepare
  const modelsRes = await runPrepare(['models', '--refresh']);
  assert.equal(modelsRes.code, 0, `ned models failed: ${modelsRes.stderr}`);
  const specLine = modelsRes.stdout.split(/\r?\n/).find(l => l.startsWith('NED_CLI_SPEC:'));
  assert.ok(specLine, `Missing NED_CLI_SPEC in models output: ${modelsRes.stdout}`);
  const modelsSpec = JSON.parse(specLine.slice('NED_CLI_SPEC:'.length));
  assert.equal(modelsSpec.action, 'exit');
  assert.equal(modelsSpec.code, 0);
  const modelLines = String(modelsSpec.stdout ?? '').trim().split(/\r?\n/);
  assert.deepEqual(modelLines, ['intranet/qwen-coder', 'intranet/qwen-main']);

  // 2) Chat-mode Orca discovery + orchestrator flow: `ned acp` with ORCA_* env, OPENCODE_CONFIG_DIR/AGENTS.md, and ~/.agents/skills/orchestration
  const orcaConfigDir = path.join(root, 'orca-config-dir');
  await mkdir(orcaConfigDir, { recursive: true });
  await writeFile(path.join(orcaConfigDir, 'AGENTS.md'), 'ORCA_STANDING_INSTRUCTION_MARKER\n');

  helper = spawn(process.execPath, [cliScript, '--internal-prepare', 'acp'], {
    cwd: project,
    env: {
      ...baseEnv,
      OPENCODE_CLIENT: 'acp',
      OPENCODE_ENABLE_QUESTION_TOOL: 'false',
      ORCA_AGENT_SESSION_ID: 'orca-chat-session-42',
      ORCA_TERMINAL_HANDLE: 'orca-handle-42',
      ORCA_AGENT_LAUNCH_TOKEN: 'orca-launch-token-42',
      OPENCODE_CONFIG_DIR: orcaConfigDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const acpSpec = await new Promise<any>((resolve, reject) => {
    let buf = '';
    let errBuf = '';
    let resolved = false;
    helper!.stderr!.on('data', d => { errBuf += d.toString(); });
    helper!.stdout!.on('data', d => {
      buf += d.toString();
      const idx = buf.indexOf('\n');
      if (idx >= 0 && !resolved) {
        const line = buf.slice(0, idx).trim();
        if (line.startsWith('NED_CLI_SPEC:')) {
          resolved = true;
          resolve(JSON.parse(line.slice('NED_CLI_SPEC:'.length)));
        }
      }
    });
    helper!.once('close', code => {
      if (!resolved) reject(new Error(`helper exited early (${code}): ${errBuf}`));
    });
  });
  assert.equal(acpSpec.action, 'exec');
  assert.equal(acpSpec.keepHelper, false, 'ned acp must hand off its lease and exit helper immediately');
  assert.ok(acpSpec.envSet?.NED_ACP_CLI_TOKEN, 'Expected NED_ACP_CLI_TOKEN in acp exec spec');
  // Helper must exit cleanly on its own without keeping a redundant Ned.exe alive
  if (helper!.exitCode === null) {
    await new Promise<void>(resolve => helper!.once('exit', () => resolve()));
  }
  assert.equal(helper!.exitCode, 0);
  assert.equal(owner.cliPeerCount(), 1, 'ACP handoff lease must remain active after helper exits');

  const acpAgent = spawn(acpSpec.program, acpSpec.args, {
    cwd: acpSpec.cwd,
    env: {
      ...process.env,
      ...acpSpec.envSet,
      ORCA_AGENT_SESSION_ID: 'orca-chat-session-42',
      ORCA_TERMINAL_HANDLE: 'orca-handle-42',
      ORCA_AGENT_LAUNCH_TOKEN: 'orca-launch-token-42',
      OPENCODE_CONFIG_DIR: orcaConfigDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  agent = acpAgent;

  const responses = new Map<number, (msg: any) => void>();
  const notifications: any[] = [];
  let lineBuf = '';
  let agentStderr = '';
  acpAgent.stderr.on('data', d => { agentStderr += d.toString(); });
  acpAgent.stdout.on('data', d => {
    lineBuf += d.toString();
    let nl: number;
    while ((nl = lineBuf.indexOf('\n')) >= 0) {
      const line = lineBuf.slice(0, nl).trim();
      lineBuf = lineBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (typeof msg.id === 'number' && responses.has(msg.id)) {
        const fn = responses.get(msg.id)!;
        responses.delete(msg.id);
        fn(msg);
      } else if (msg.method === 'session/update') {
        notifications.push(msg);
      }
    }
  });

  const rpc = (id: number, method: string, params: unknown) => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ACP ${method} timed out; stderr=${agentStderr}`)), 30_000);
    responses.set(id, msg => { clearTimeout(timer); resolve(msg); });
    acpAgent.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  const initRes = await rpc(1, 'initialize', { protocolVersion: 1, clientCapabilities: { elicitation: { form: {}, url: {} }, _meta: { 'opencode/childSessions': true } } });
  assert.equal(initRes.error, undefined, JSON.stringify(initRes));
  assert.equal(initRes.result?.agentInfo?.name, 'Ned');
  assert.deepEqual(initRes.result?.authMethods, [], 'Offline Ned ACP must not advertise opencode-login authMethods');
  assert.ok(initRes.result?.agentCapabilities?.sessionCapabilities?.delete, 'Orca requires sessionCapabilities.delete for disposable model listing');

  // Orca Native Chat may attach host mcpServers or additionalDirectories; ned acp strips them cleanly while keeping Ned-only isolation
  const newRes = await rpc(2, 'session/new', {
    cwd: project,
    mcpServers: [{ name: 'orca-host-mcp', type: 'http', url: 'http://127.0.0.1:9999/mcp', headers: [] }],
    additionalDirectories: [root],
  });
  assert.equal(newRes.error, undefined, JSON.stringify(newRes));
  assert.ok(newRes.result?.sessionId, 'Expected sessionId from ACP session/new');
  const configOptions = JSON.stringify(newRes.result?.configOptions ?? []);
  assert.match(configOptions, /intranet\/qwen-main/);
  assert.match(configOptions, /intranet\/qwen-coder/);
  assert.equal(projectPrompts, 0, 'GUI selectProject must not be called during ned acp');
  assert.equal(runtime.isProjectAuthorized(project), false, 'ned acp must not pollute approved-projects.json');

  // Verify the attached CLI/ACP session policy received ACP origin and Orca identity env vars
  const boundPolicy = runtime.getSessionPolicy(newRes.result.sessionId);
  assert.equal(boundPolicy?.origin, 'acp');
  assert.equal(boundPolicy?.orcaContext, true);
  assert.equal(boundPolicy?.orcaEnv?.ORCA_AGENT_SESSION_ID, 'orca-chat-session-42');
  assert.equal(boundPolicy?.orcaEnv?.ORCA_TERMINAL_HANDLE, 'orca-handle-42');
  assert.equal(boundPolicy?.orcaEnv?.ORCA_AGENT_LAUNCH_TOKEN, 'orca-launch-token-42');
  const hudSnap = runtime.hudSnapshot();
  const hudEntry = hudSnap.sessions.find(s => s.id === newRes.result.sessionId);
  assert.equal(hudEntry?.origin, 'acp');
  assert.equal(hudEntry?.projectName, path.basename(project));

  const setModelRes = await rpc(3, 'session/set_config_option', { sessionId: newRes.result.sessionId, configId: 'model', value: 'intranet/qwen-coder' });
  assert.equal(setModelRes.error, undefined, JSON.stringify(setModelRes));
  assert.match(JSON.stringify(setModelRes.result?.configOptions ?? []), /intranet\/qwen-coder/);

  // Send `/orchestration` directly; Ned must expand the Orca orchestration skill AND inject OPENCODE_CONFIG_DIR/AGENTS.md once
  const promptRes = await rpc(4, 'session/prompt', {
    sessionId: newRes.result.sessionId,
    prompt: [{ type: 'text', text: '/orchestration coordinate workers' }],
    _meta: { promptId: 'orca-p1', requestId: 'orca-p1' },
  });
  assert.equal(promptRes.error, undefined, JSON.stringify(promptRes));
  assert.equal(promptRes.result?.stopReason, 'end_turn');
  const cmdUpdates = notifications.filter(n => n.params?.update?.sessionUpdate === 'available_commands_update');
  const advertisedNames = new Set(cmdUpdates.flatMap(n => (n.params?.update?.availableCommands ?? []).map((c: any) => c.name)));
  assert.ok(advertisedNames.has('orchestration'), `Expected /orchestration command in ${JSON.stringify([...advertisedNames])}`);
  const allUpstreamPrompts = JSON.stringify(modelRequests);
  assert.match(allUpstreamPrompts, /ORCA_ORCHESTRATION_BODY_MARKER/);
  assert.match(allUpstreamPrompts, /ORCA_STANDING_INSTRUCTION_MARKER/);

  // 2b) Real file edit over Orca ned acp (no fs.readTextFile capability) must not fail with "Editor buffer check unavailable"
  const editPromptRes = await rpc(5, 'session/prompt', {
    sessionId: newRes.result.sessionId,
    prompt: [{ type: 'text', text: 'ORCA_EDIT_TEST' }],
    _meta: { promptId: 'orca-p2', requestId: 'orca-p2' },
  });
  assert.equal(editPromptRes.error, undefined, JSON.stringify(editPromptRes));
  assert.equal(editPromptRes.result?.stopReason, 'end_turn');
  assert.equal(await readFile(path.join(project, 'orca-note.txt'), 'utf8'), 'after-orca\n');

  const delRes = await rpc(6, 'session/delete', { sessionId: newRes.result.sessionId });
  assert.equal(delRes.error, undefined, JSON.stringify(delRes));

  // Shut down Orca ACP agent -> claimed lease and ephemeral project authorization are cleaned up without helper
  acpAgent.stdin.end();
  await new Promise<void>(resolve => acpAgent.once('exit', () => resolve()));
  for (let i = 0; i < 30 && owner.cliPeerCount() !== 0; i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(owner.cliPeerCount(), 0);
  assert.equal(runtime.isProjectAllowed(project), false);

  // 3) External editor (pure Zed) ned acp WITH fs.readTextFile=true still enforces unsaved buffer protection
  zedHelper = spawn(process.execPath, [cliScript, '--internal-prepare', 'acp'], {
    cwd: project,
    env: baseEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const zedSpec = await new Promise<any>((resolve, reject) => {
    let buf = '';
    let errBuf = '';
    let resolved = false;
    zedHelper!.stderr!.on('data', d => { errBuf += d.toString(); });
    zedHelper!.stdout!.on('data', d => {
      buf += d.toString();
      const idx = buf.indexOf('\n');
      if (idx >= 0 && !resolved) {
        const line = buf.slice(0, idx).trim();
        if (line.startsWith('NED_CLI_SPEC:')) {
          resolved = true;
          resolve(JSON.parse(line.slice('NED_CLI_SPEC:'.length)));
        }
      }
    });
    zedHelper!.once('close', code => {
      if (!resolved) reject(new Error(`zed helper exited early (${code}): ${errBuf}`));
    });
  });
  assert.equal(zedSpec.keepHelper, false);
  if (zedHelper!.exitCode === null) {
    await new Promise<void>(resolve => zedHelper!.once('exit', () => resolve()));
  }
  assert.equal(zedHelper!.exitCode, 0);
  zedAgent = spawn(zedSpec.program, zedSpec.args, {
    cwd: zedSpec.cwd,
    env: { ...process.env, ...zedSpec.envSet },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const zedResponses = new Map<number, (msg: any) => void>();
  let zedBuf = '';
  let zedStderr = '';
  let zedDirty = false;
  let zedBufferReads = 0;
  zedAgent.stderr!.on('data', d => { zedStderr += d.toString(); });
  zedAgent.stdout!.on('data', d => {
    zedBuf += d.toString();
    let nl: number;
    while ((nl = zedBuf.indexOf('\n')) >= 0) {
      const line = zedBuf.slice(0, nl).trim();
      zedBuf = zedBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'fs/read_text_file') {
        zedBufferReads++;
        zedAgent!.stdin!.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: zedDirty ? 'unsaved-zed-edit\n' : 'after-orca\n' },
        }) + '\n');
      } else if (typeof msg.id === 'number' && zedResponses.has(msg.id)) {
        const fn = zedResponses.get(msg.id)!;
        zedResponses.delete(msg.id);
        fn(msg);
      }
    }
  });
  const zedRpc = (id: number, method: string, params: unknown) => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Zed ACP ${method} timed out; stderr=${zedStderr}`)), 30_000);
    zedResponses.set(id, msg => { clearTimeout(timer); resolve(msg); });
    zedAgent!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const zedInit = await zedRpc(1, 'initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false } });
  assert.equal(zedInit.error, undefined, JSON.stringify(zedInit));
  const zedNew = await zedRpc(2, 'session/new', { cwd: project, mcpServers: [] });
  assert.equal(zedNew.error, undefined, JSON.stringify(zedNew));
  const sampleProposal = { id: 'zed-buf-1', callId: 'call-zed-1', path: 'orca-note.txt', before: 'after-orca\n', after: 'from-zed\n', baseHash: 'sha256:test', operation: 'write' as const, status: 'pending' as const };
  await owner.checkBuffer(zedNew.result.sessionId, project, sampleProposal);
  assert.ok(zedBufferReads >= 1, 'Expected fs/read_text_file to be called when client advertises readTextFile=true');
  zedDirty = true;
  await assert.rejects(
    owner.checkBuffer(zedNew.result.sessionId, project, sampleProposal),
    /저장하지 않은 편집기 변경이 있습니다/,
  );
  await zedRpc(3, 'session/delete', { sessionId: zedNew.result.sessionId });
  zedAgent.stdin!.end();
  await new Promise<void>(resolve => zedAgent!.once('exit', () => resolve()));
  for (let i = 0; i < 30 && owner.cliPeerCount() !== 0; i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(owner.cliPeerCount(), 0);
  assert.equal(runtime.isProjectAllowed(project), false);
});

const installedCliLauncher = process.env.NED_TEST_RESOURCES
  ? path.join(path.dirname(process.env.NED_TEST_RESOURCES), 'bin', 'ned.exe')
  : '';

test('installed Windows ned.exe kills child processes via Job Object when terminated abruptly', { skip: process.platform !== 'win32' || !installedCliLauncher || !existsSync(installedCliLauncher), timeout: 30000 }, async t => {
  const stage = await realpath(await mkdtemp(path.join(tmpdir(), 'ned-job-object-')));
  t.after(async () => {
    await new Promise(r => setTimeout(r, 200));
    await rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
  });

  const pidFile = path.join(stage, 'child.pid');
  const sleeperScript = path.join(stage, 'sleeper.cjs');
  await writeFile(sleeperScript, [
    'const fs = require("node:fs");',
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
    'setInterval(() => {}, 1000);',
  ].join('\n'), 'utf8');

  const prepareScript = path.join(stage, 'prepare.cjs');
  await writeFile(prepareScript, [
    'const spec = {',
    '  action: "exec",',
    `  program: ${JSON.stringify(process.execPath)},`,
    `  cwd: ${JSON.stringify(stage)},`,
    `  args: [${JSON.stringify(sleeperScript)}],`,
    '  envSet: { ELECTRON_RUN_AS_NODE: "1" },',
    '  envRemove: [],',
    '  keepHelper: false,',
    '};',
    'process.stdout.write("NED_CLI_SPEC:" + JSON.stringify(spec) + "\\n");',
    'process.exit(0);',
  ].join('\n'), 'utf8');

  const launcher = spawn(installedCliLauncher, ['acp'], {
    cwd: stage,
    env: {
      ...process.env,
      NED_CLI_NODE_EXECUTABLE: process.execPath,
      NED_CLI_SCRIPT: prepareScript,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let childPid = 0;
  for (let i = 0; i < 80; i++) {
    if (existsSync(pidFile)) {
      const parsed = Number((await readFile(pidFile, 'utf8')).trim());
      if (Number.isInteger(parsed) && parsed > 0) { childPid = parsed; break; }
    }
    await new Promise(r => setTimeout(r, 50));
  }
  assert.ok(childPid > 0, 'Expected child process launched by ned.exe to report its PID');

  // Verify child is alive, then terminate ned.exe abruptly (simulating Orca exit / TerminateProcess)
  process.kill(childPid, 0);
  launcher.kill();
  await new Promise<void>(resolve => launcher.once('exit', () => resolve()));

  // Windows Job Object (KILL_ON_JOB_CLOSE) must terminate the child promptly without leaving an orphan
  let alive = true;
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(childPid, 0);
      await new Promise(r => setTimeout(r, 50));
    } catch {
      alive = false;
      break;
    }
  }
  if (alive) {
    try { process.kill(childPid, 'SIGKILL'); } catch {}
  }
  assert.equal(alive, false, `Child PID ${childPid} survived abrupt ned.exe termination as an orphan`);
});
