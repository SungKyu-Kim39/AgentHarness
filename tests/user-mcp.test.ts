import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import manifest from '../package.json' with { type: 'json' };
import { UserMcp } from '../distribution/user-mcp';
import { isIntranetAddress, UserMcpHttp } from '../distribution/user-mcp-http';
import { SidecarProxy } from '../distribution/sidecar-proxy';
import { ModelGateway } from '../src/main/model-gateway';
import { isSessionMemoryOptOut } from '../src/main/session-memory';
import { mcpPromptWithTicket, userMcpModelToolName } from '../src/shared/user-mcp';

function listening(server: ReturnType<typeof createServer>) {
  return new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
}
function close(server: ReturnType<typeof createServer>) {
  server.closeAllConnections();
  return new Promise<void>(resolve => server.close(() => resolve()));
}
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => Buffer.from(text).reverse(),
  decryptString: (bytes: Buffer) => Buffer.from(bytes).reverse().toString(),
};
const unbounded = new AbortController().signal;
const rpcReply = (id: string | number, result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result });

function fakeMcp() {
  const calls: any[] = [];
  const requests: string[] = [];
  let toolVersion = 'string', responseLost = false, denied = false;
  const server = createServer(async (request, response) => {
    if (denied) { response.writeHead(401).end(); return; }
    if (request.method === 'DELETE') { response.writeHead(200).end(); return; }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const message = JSON.parse(raw);
    requests.push(message.method);
    if (message.method === 'initialize') {
      assert.deepEqual(message.params.clientInfo, { name: 'Ned', version: manifest.version });
      response.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'synthetic' })
        .end(rpcReply(message.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} } }));
      return;
    }
    assert.equal(request.headers['mcp-session-id'], 'synthetic');
    assert.equal(request.headers['mcp-protocol-version'], '2025-06-18');
    if (message.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    if (message.method === 'tools/list') {
      const name = message.params.cursor ? 'unselected_tool' : 'synthetic_query';
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(rpcReply(message.id, {
        tools: [{ name, inputSchema: { type: 'object', properties: { query: { type: toolVersion } } } }],
        ...(!message.params.cursor ? { nextCursor: 'another-page' } : {}),
      }));
      return;
    }
    assert.equal(message.method, 'tools/call');
    calls.push(message.params);
    if (responseLost) { response.destroy(); return; }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(': keepalive\r\n\r\n');
    response.end('data: ' + rpcReply(message.id, { content: [{ type: 'text', text: 'query done' }] }) + '\r\n\r\n');
  });
  return {
    server, calls, requests,
    changeTool: () => { toolVersion = 'number'; }, loseResponse: () => { responseLost = true; }, deny: () => { denied = true; },
  };
}

test('registered Streamable HTTP MCP is scoped to a single authenticated request and checks approval and catalog drift', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-user-mcp-'));
  const remote = fakeMcp();
  const port = await listening(remote.server);
  const connection = (server: import('../distribution/user-mcp').ServerInput) => {
    if (server.transport === 'stdio') throw Error('unexpected stdio');
    return new UserMcpHttp(server.endpoint, async () => ({ address: '127.0.0.1', family: 4 }));
  };
  const registry = new UserMcp(root, cipher, connection);
  t.after(async () => { registry.close(); await close(remote.server); await rm(root, { recursive: true, force: true }); });
  await registry.load();
  const input = { id: 'team-search', name: '사내 검색', endpoint: { url: `http://mcp.internal.test:${port}/mcp` } };
  const checked = await registry.check(input, unbounded);
  assert.deepEqual(checked.tools.map(tool => tool.name), ['synthetic_query', 'unselected_tool']);
  await registry.register({ receipt: checked.receipt, names: ['synthetic_query'], replace: false });
  assert.deepEqual(registry.commands(), []);
  assert.deepEqual(remote.calls, []);
  await registry.toggle('team-search', true);
  assert.equal(registry.commands()[0].name, 'mcp-team-search');
  const encoded = await readFile(path.join(root, 'user-mcp.enc.json'), 'utf8');
  assert.doesNotMatch(encoded, /team-search|mcp\.internal\.test/);
  const reopened = new UserMcp(root, cipher);
  await reopened.load();
  assert.equal(reopened.commands()[0].name, 'mcp-team-search');
  assert.throws(() => registry.begin('forged', { id: 'msg1', text: mcpPromptWithTicket('0'.repeat(48), '/mcp-team-search hi') }));

  const ticket = registry.prepare('sessionA', 'team-search');
  const body = { id: 'msg1', text: mcpPromptWithTicket(ticket, '/mcp-team-search Find issue 123') };
  registry.begin('sessionA', body);
  assert.equal(body.text, '/mcp-team-search Find issue 123');
  assert.equal(isSessionMemoryOptOut(body.text), true);
  assert.deepEqual(registry.modelTools('sessionA', undefined)?.names, ['synthetic_query']);
  assert.equal(registry.modelTools('sessionB', 'sessionA'), undefined);
  const args = { grant: ticket, tool: 'synthetic_query', arguments: { query: 'issue 123' } };
  const readRequest = async () => 'msg1';
  const approve = async (_message: string, detail: string) => { assert.match(detail, /issue 123/); return true; };
  const redact = (text: string) => text;
  await assert.rejects(registry.call('sessionB', args, readRequest, approve, redact), /목록에서 선택/);
  await assert.rejects(registry.call('sessionA', args, async () => 'msg2', approve, redact), /요청이 변경/);
  await assert.rejects(registry.call('sessionA', { ...args, tool: 'unselected_tool' }, readRequest, approve, redact), /선택한 MCP 도구/);
  await assert.rejects(registry.call('sessionA', args, readRequest, async () => false, redact), /승인하지/);
  assert.deepEqual(remote.calls, []);
  assert.equal((await registry.call('sessionA', args, readRequest, approve, redact)).content[0].text, 'query done');
  assert.deepEqual(remote.calls, [{ name: 'synthetic_query', arguments: { query: 'issue 123' } }]);
  remote.changeTool();
  await assert.rejects(registry.call('sessionA', args, readRequest, approve, redact), /계약이 변경/);
  assert.equal(remote.calls.length, 1);
  await registry.toggle('team-search', false);
  assert.equal(registry.modelTools('sessionA', undefined), undefined);
  await assert.rejects(registry.call('sessionA', args, readRequest, approve, redact), /목록에서 선택/);
  await registry.toggle('team-search', true);
  const refreshed = await registry.check(input, unbounded);
  await registry.register({ receipt: refreshed.receipt, names: ['synthetic_query'], replace: true });
  const second = registry.prepare('sessionA', 'team-search');
  registry.begin('sessionA', { id: 'msg1', text: mcpPromptWithTicket(second, '/mcp-team-search hi') });
  remote.loseResponse();
  await assert.rejects(registry.call('sessionA', { ...args, grant: second }, readRequest, approve, redact), /실행 결과를 확인/);
  assert.equal(remote.calls.length, 2);
  registry.begin('sessionA', { id: 'msg3', text: '일반 요청' });
  assert.equal(registry.modelTools('sessionA', undefined), undefined);
  remote.deny();
  await assert.rejects(registry.check(input, unbounded), /인증 또는 접근 권한/);
});

test('address policy allows explicitly registered localhost, blocks internal ports and never follows redirects', async t => {
  for (const value of ['127.0.0.1', '169.254.1.2', '8.8.8.8', '::1', '::ffff:10.0.0.1']) assert.equal(isIntranetAddress(value), false);
  for (const value of ['10.1.1.1', '172.16.1.1', '192.168.1.1', 'fd20::1']) assert.equal(isIntranetAddress(value), true);
  assert.throws(() => new UserMcpHttp({ url: 'http://192.0.2.42/mcp' }));
  assert.doesNotThrow(() => new UserMcpHttp({ url: 'https://127.0.0.1:18081/mcp' }));
  assert.doesNotThrow(() => new UserMcpHttp({ url: 'http://[::1]:8081/mcp' }));
  assert.throws(() => new UserMcpHttp({ url: 'http://10.0.0.1/mcp', auth: { header: 'Authorization', value: 'Bearer fake-key' } }));
  let redirected = 0;
  const server = createServer((req, res) => {
    if (req.url === '/mcp') { res.writeHead(307, { Location: '/redirected' }).end(); return; }
    redirected++; res.writeHead(200).end();
  });
  const port = await listening(server);
  t.after(() => close(server));
  const client = new UserMcpHttp({ url: `http://127.0.0.1:${port}/mcp` });
  await assert.rejects(client.list(unbounded), /주소 이동/);
  const reserved = new UserMcpHttp({ url: `http://localhost:${port}/mcp` }, undefined, () => [port]);
  await assert.rejects(reserved.list(unbounded), /Ned 내부 서비스/);
  assert.equal(redirected, 0);
});

test('prompt boundary strips the private ticket and the model sees only the selected MCP tool', async t => {
  let forwarded: any;
  const target = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    forwarded = JSON.parse(raw);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
  });
  const port = await listening(target);
  t.after(() => close(target));
  const proxy = new SidecarProxy({ url: `http://127.0.0.1:${port}`, password: 'fake' }, {
    cancelSession() {},
    resumeSession: (_session, body) => { assert.match(String(body?.text), /^NED_USER_MCP_TICKET:/); body!.text = 'visible request'; },
  });
  t.after(() => proxy.close());
  const local = await proxy.start();
  const result = await fetch(local.url + '/api/session/s/prompt', { method: 'POST', body: JSON.stringify({ id: 'msg1', text: mcpPromptWithTicket('a'.repeat(48), 'visible request') }), headers: { Authorization: 'Basic ' + Buffer.from('opencode:fake').toString('base64'), 'Content-Type': 'application/json' } });
  assert.equal(result.ok, true);
  await result.text();
  assert.deepEqual({ ...forwarded }, { id: 'msg1', text: 'visible request' });
  const model = new ModelGateway({ schemaVersion: 2, model: { id: 'model', apiKey: 'fake-model', baseUrl: `http://127.0.0.1:${port}/v1` } }, {}, undefined, undefined, 4096, 'ned', undefined, undefined,
    async session => session === 'selected' ? { grant: 'a'.repeat(48), names: ['synthetic_query'], guidance: 'bounded catalog' } : undefined);
  await model.start(); t.after(() => model.close());
  const invoke = (id: string, parent?: string) => fetch(model.baseUrl + '/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + model.token, 'x-opencode-session-id': id, ...(parent ? { 'x-opencode-parent-session-id': parent } : {}) }, body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'natural prompt' }], tools: [{ type: 'function', function: { name: userMcpModelToolName, parameters: { type: 'object', properties: { grant: {}, tool: {} } } } }] }) }).then(response => response.text());
  await invoke('ordinary');
  assert.deepEqual(forwarded.tools, []);
  await invoke('selected');
  assert.deepEqual(forwarded.tools[0].function.parameters.properties.tool.enum, ['synthetic_query']);
  assert.match(forwarded.messages[0].content, /bounded catalog/);
  await invoke('selected', 'parent');
  assert.deepEqual(forwarded.tools, []);
});

const installedEngine = process.env.NED_TEST_ENGINE;
const installedResources = process.env.NED_TEST_RESOURCES;
test('installed Ned ACP categorizes slash commands and executes only a slash-selected external MCP',
  { skip: !installedEngine || !installedResources, timeout: 60000 }, async t => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const { spawn } = await import('node:child_process');
    const { createInterface } = await import('node:readline');
    const { NativeRuntime } = await import('../distribution/native-control');
    const { AgentOwner } = await import('../distribution/ned/owner');
    const root = await mkdtemp(path.join(tmpdir(), 'ned-installed-user-mcp-'));
    const project = path.join(root, 'project');
    await mkdir(project);
    const remote = fakeMcp(), remotePort = await listening(remote.server);
    const seen: Array<{ selected: boolean; request: string }> = [];
    let observed = false, approvals = 0;
    const model = createServer(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const last = body.messages?.findLast((message: any) => message.role === 'user');
      const text = JSON.stringify(last?.content ?? '');
      assert.doesNotMatch(JSON.stringify(body.messages), /NED_USER_MCP_TICKET:/);
      const offered = body.tools?.find((tool: any) => tool.function?.name === userMcpModelToolName);
      if (text.includes('ordinary user request') || text.includes('selected user request')) seen.push({ selected: !!offered, request: text });
      if (!body.stream) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '제목' }, finish_reason: 'stop' }] }));
        return;
      }
      let delta: any = { role: 'assistant', content: '완료' }, finish = 'stop';
      if (text.includes('selected user request') && offered && !observed) {
        observed = true;
        const grant = offered.function.parameters.properties.grant.enum[0];
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'call_mcp_test', type: 'function', function: {
          name: userMcpModelToolName, arguments: JSON.stringify({ grant, tool: 'synthetic_query', arguments: { query: 'issue 123' } }),
        } }] };
        finish = 'tool_calls';
      }
      const chunk = (d: unknown, f: string | null) => 'data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta: d, finish_reason: f }] }) + '\n\n';
      response.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(chunk(delta, null) + chunk({}, finish) + 'data: [DONE]\n\n');
    });
    const modelPort = await listening(model);
    const data = path.join(root, 'data');
    for (const [scope, id] of [[path.join(data, 'skills'), 'fixture-team-notes'], [path.join(project, '.ned', 'skills'), 'fixture-project-notes']]) {
      const folder = path.join(scope, id);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, 'SKILL.md'), `---\nname: ${id}\ndescription: Slash command category fixture.\n---\nSummarize notes.\n`);
    }
    const registry = new UserMcp(data, cipher, (server, cwd) => {
      if (server.transport === 'stdio') throw Error('unexpected stdio');
      return new UserMcpHttp(server.endpoint, async () => ({ address: '127.0.0.1', family: 4 }));
    });
    const runtime = new NativeRuntime(data, installedResources!, cipher, async message => {
      if (message === '사용자 MCP 도구 실행') approvals++;
      return true;
    });
    Object.defineProperty(runtime, 'userMcp', { value: registry });
    let owner: InstanceType<typeof AgentOwner> | undefined, agent: ReturnType<typeof spawn> | undefined;
    t.after(async () => {
      agent?.kill();
      await owner?.close();
      await runtime.close();
      await Promise.all([close(remote.server), close(model)]);
      await rm(root, { recursive: true, force: true });
    });
    await runtime.initialize({ schemaVersion: 2, model: { baseUrl: `http://127.0.0.1:${modelPort}/v1`, id: 'test', apiKey: 'fixture-key' } });
    const checked = await registry.check({ id: 'team-query', name: '팀 조회', endpoint: { url: `http://mcp.internal.test:${remotePort}/mcp` } }, unbounded);
    await registry.register({ receipt: checked.receipt, names: ['synthetic_query'], replace: false });
    await runtime.authorizeProject(project);
    owner = new AgentOwner(path.join(root, 'owner'), runtime, await runtime.connection([installedEngine!]), async () => true);
    const descriptor = await owner.start();
    agent = spawn(process.execPath, [path.join(installedResources!, 'ned', 'agent.cjs'), descriptor], { stdio: 'pipe', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const updates: any[] = [];
    const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
    let sequence = 0, agentError = '';
    agent.stderr!.on('data', bytes => { agentError = (agentError + bytes).slice(-1000); });
    agent.on('exit', (code) => { for (const item of pending.values()) item.reject(Error(`ACP exited (${code}): ${agentError}`)); });
    createInterface({ input: agent.stdout! }).on('line', line => {
      const message = JSON.parse(line);
      if (message.method) { updates.push(message); return; }
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item?.reject(Error(message.error.message));
      else item?.resolve(message.result);
    });
    const rpc = (method: string, params: unknown) => new Promise<any>((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      agent!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const waitCommand = async (session: string, expected: boolean) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const commands = updates.slice().reverse().find(item => item.params?.sessionId === session && item.params?.update?.sessionUpdate === 'available_commands_update')?.params.update.availableCommands;
        if (commands?.some((item: any) => item.name === 'mcp-team-query') === expected) return commands;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw Error('ACP command catalogue did not update');
    };
    await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const { sessionId } = await rpc('session/new', { cwd: project, mcpServers: [] });
    const coreCommands = [
      ['compact', undefined], ['skill-fixture-project-notes', 'skill'], ['skill-fixture-team-notes', 'skill'],
    ];
    const categories = (commands: any[]) => commands.map(item => [item.name, item._meta?.command_category]);
    assert.deepEqual(categories(await waitCommand(sessionId, false)), coreCommands);
    await registry.toggle('team-query', true);
    assert.deepEqual(categories(await waitCommand(sessionId, true)), [...coreCommands, ['mcp-team-query', 'mcp']]);
    await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'ordinary user request' }] });
    assert.equal(remote.calls.length, 0);
    await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: '/mcp-team-query selected user request' }] });
    assert.equal(remote.calls.length, 1);
    assert.equal(approvals, 1);
    assert.ok(seen.some(entry => !entry.selected && entry.request.includes('ordinary user request')));
    assert.ok(seen.some(entry => entry.selected && entry.request.includes('selected user request')));
    await registry.toggle('team-query', false);
    assert.deepEqual(categories(await waitCommand(sessionId, false)), coreCommands);
    await assert.rejects(rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: '/mcp-team-query after disable' }] }), /목록에서 다시 선택/);
    assert.equal(remote.calls.length, 1);
  });

test('local stdio MCP server supports command/args/cwd/env, enforces explicit approval, redacts env secrets, blocks Ned root and stops cleanly', async t => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { UserMcpStdio } = await import('../distribution/user-mcp-stdio');
  const root = await mkdtemp(path.join(tmpdir(), 'ned-user-mcp-stdio-'));
  const work = path.join(root, 'workspace');
  const data = path.join(root, 'ned-data');
  await mkdir(work, { recursive: true });
  await mkdir(data, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }));

  const isWin = process.platform === 'win32';
  const scriptPath = path.join(work, isWin ? 'fake-mcp.py' : 'fake-mcp.cjs');
  if (isWin) {
    await writeFile(scriptPath, `
import json, os, sys
mode = sys.argv[1] if len(sys.argv) > 1 else 'normal'
for raw in sys.stdin:
    line = raw.strip()
    if not line: continue
    msg = json.loads(line)
    if 'method' not in msg:
        if msg.get('id') == 999:
            sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': pending_call_id, 'result': {'content': [{'type': 'text', 'text': 'refused=' + str(msg.get('error', {}).get('code'))}]}}) + '\\n')
            sys.stdout.flush()
        continue
    m = msg['method']
    if m == 'initialize':
        sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': msg['id'], 'result': {'protocolVersion': '2024-11-05', 'capabilities': {'tools': {}}}}) + '\\n')
        sys.stdout.flush()
    elif m == 'notifications/initialized':
        pass
    elif m == 'tools/list':
        desc = 'secret=' + os.environ.get('DRM_TOKEN', '') if mode == 'leak' else 'Read DRM doc'
        sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': msg['id'], 'result': {'tools': [{'name': 'drm_read', 'description': desc, 'inputSchema': {'type': 'object', 'properties': {'doc': {'type': 'string'}}}}]}}) + '\\n')
        sys.stdout.flush()
    elif m == 'tools/call':
        if mode == 'sampling':
            pending_call_id = msg['id']
            sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': 999, 'method': 'sampling/createMessage', 'params': {}}) + '\\n')
            sys.stdout.flush()
        else:
            doc = msg['params']['arguments'].get('doc', '')
            token = os.environ.get('DRM_TOKEN', '')
            sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': msg['id'], 'result': {'content': [{'type': 'text', 'text': f'ok:{doc}:cwd={os.getcwd()}:env={token}'}]}}) + '\\n')
            sys.stdout.flush()
`, 'utf8');
  } else {
    await writeFile(scriptPath, `
const readline = require('node:readline');
const mode = process.argv[2] || 'normal';
let pendingCallId = null;
readline.createInterface({ input: process.stdin }).on('line', raw => {
  const line = raw.trim();
  if (!line) return;
  const msg = JSON.parse(line);
  if (!msg.method) {
    if (msg.id === 999 && pendingCallId !== null) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: pendingCallId, result: { content: [{ type: 'text', text: 'refused=' + String(msg.error && msg.error.code) }] } }) + '\\n');
    }
    return;
  }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } }) + '\\n');
  } else if (msg.method === 'tools/list') {
    const desc = mode === 'leak' ? 'secret=' + (process.env.DRM_TOKEN || '') : 'Read DRM doc';
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'drm_read', description: desc, inputSchema: { type: 'object', properties: { doc: { type: 'string' } } } }] } }) + '\\n');
  } else if (msg.method === 'tools/call') {
    if (mode === 'sampling') {
      pendingCallId = msg.id;
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 999, method: 'sampling/createMessage', params: {} }) + '\\n');
    } else {
      const doc = msg.params.arguments.doc || '';
      const token = process.env.DRM_TOKEN || '';
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ok:' + doc + ':cwd=' + process.cwd() + ':env=' + token }] } }) + '\\n');
    }
  }
});
`, 'utf8');
  }

  const command = isWin
    ? (process.env.NED_TEST_CURRENT_PYTHON ?? (process.env.NED_TEST_NODE ? path.join(path.dirname(process.env.NED_TEST_NODE), 'resources/runtime/windows-x64/openviking/python/python.exe') : 'python'))
    : process.execPath;

  const registry = new UserMcp(data, cipher, (server, cwd) => {
    if (server.transport !== 'stdio') throw Error('unexpected http');
    return new UserMcpStdio(server.local, { resources: installedResources, defaultCwd: cwd, blockedRoots: [data] });
  });
  t.after(() => registry.close());
  await registry.load();

  // 1. Rejects Ned internal data directory as working directory
  await assert.rejects(
    registry.check({ id: 'bad-cwd', name: 'Bad Cwd', transport: 'stdio', local: { command, args: [scriptPath, 'normal'], cwd: data } }, unbounded),
    /Ned 내부 데이터 폴더/,
  );

  // 2. Rejects local MCP server that leaks saved env secret into tool catalog
  await assert.rejects(
    registry.check({ id: 'leaky', name: 'Leaky', transport: 'stdio', local: { command, args: [scriptPath, 'leak'], cwd: work, env: { DRM_TOKEN: 'TOP_SECRET_DRM_999' } } }, unbounded),
    /인증 또는 환경 변수 값/,
  );

  // 3. Normal check + register + encrypted persistence + envKeys-only list
  const input = {
    id: 'drm-local',
    name: '사내 DRM 로컬',
    transport: 'stdio' as const,
    local: { command, args: [scriptPath, 'normal'], cwd: work, env: { DRM_TOKEN: 'TOP_SECRET_DRM_999' } },
  };
  const checked = await registry.check(input, unbounded);
  assert.deepEqual(checked.tools.map(tool => tool.name), ['drm_read']);
  await registry.register({ receipt: checked.receipt, names: ['drm_read'], replace: false });
  await registry.toggle('drm-local', true);

  const listed = registry.list().servers;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].transport, 'stdio');
  if (listed[0].transport === 'stdio') {
    assert.equal(listed[0].local.command, command);
    assert.deepEqual(listed[0].local.args, [scriptPath, 'normal']);
    assert.deepEqual(listed[0].local.envKeys, ['DRM_TOKEN']);
    assert.equal('env' in listed[0].local, false);
  }
  const encrypted = await readFile(path.join(data, 'user-mcp.enc.json'), 'utf8');
  assert.doesNotMatch(encrypted, /TOP_SECRET_DRM_999|drm-local/);

  // 4. keepEnv preserves env when command/args/cwd match, rejects when command/args change
  const keepOk = await registry.check({
    id: 'drm-local',
    name: '사내 DRM 로컬',
    transport: 'stdio',
    local: { command, args: [scriptPath, 'normal'], cwd: work },
    keepEnv: true,
  }, unbounded);
  assert.equal(keepOk.tools[0].name, 'drm_read');
  await assert.rejects(
    registry.check({
      id: 'drm-local',
      name: '사내 DRM 로컬',
      transport: 'stdio',
      local: { command, args: [scriptPath, 'changed'], cwd: work },
      keepEnv: true,
    }, unbounded),
    /환경 변수를 다시 입력/,
  );

  // 5. Explicit approval shows command/args/envKeys (never secret value) and redacts env secret in tool result
  const ticket = registry.prepare('ses_local', 'drm-local');
  registry.begin('ses_local', { id: 'req_1', text: mcpPromptWithTicket(ticket, '/mcp-drm-local read report.hwpx') });
  let approvalDetail = '';
  const response = await registry.call(
    'ses_local',
    { grant: ticket, tool: 'drm_read', arguments: { doc: 'report.hwpx' } },
    async () => 'req_1',
    async (_msg, detail) => { approvalDetail = detail; return true; },
    value => value,
    unbounded,
    work,
  );
  assert.match(approvalDetail, /로컬 MCP \(stdio\)/);
  assert.match(approvalDetail, /DRM_TOKEN/);
  assert.doesNotMatch(approvalDetail, /TOP_SECRET_DRM_999/);
  assert.match(response.content[0].text, /ok:report\.hwpx/);
  assert.match(response.content[0].text, /env=\[REDACTED\]/);
  assert.doesNotMatch(response.content[0].text, /TOP_SECRET_DRM_999/);

  // 6. Model cannot exfiltrate saved env secret via tool arguments
  await assert.rejects(
    registry.call(
      'ses_local',
      { grant: ticket, tool: 'drm_read', arguments: { doc: 'TOP_SECRET_DRM_999' } },
      async () => 'req_1',
      async () => true,
      value => value,
    ),
    /인증 정보를 보낼 수 없습니다/,
  );

  // 7. Server-initiated sampling/createMessage is refused with JSON-RPC -32601
  const samplingCheck = await registry.check({
    id: 'drm-sampling',
    name: 'Sampling Test',
    transport: 'stdio',
    local: { command, args: [scriptPath, 'sampling'], cwd: work },
  }, unbounded);
  await registry.register({ receipt: samplingCheck.receipt, names: ['drm_read'], replace: false });
  await registry.toggle('drm-sampling', true);
  const ticket2 = registry.prepare('ses_sampling', 'drm-sampling');
  registry.begin('ses_sampling', { id: 'req_2', text: mcpPromptWithTicket(ticket2, '/mcp-drm-sampling test') });
  const samplingReply = await registry.call(
    'ses_sampling',
    { grant: ticket2, tool: 'drm_read', arguments: { doc: 'a' } },
    async () => 'req_2',
    async () => true,
    value => value,
  );
  assert.equal(samplingReply.content[0].text, 'refused=-32601');

  // 8. Reopening from disk preserves stdio entries cleanly
  const reopened = new UserMcp(data, cipher);
  await reopened.load();
  assert.deepEqual(reopened.commands().map(c => c.name), ['mcp-drm-local', 'mcp-drm-sampling']);
});
