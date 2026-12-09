import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import { SidecarProxy, type CliProxyHooks } from '../distribution/sidecar-proxy';
import { CliRelay } from '../distribution/ned/cli-relay';
import type { CliClientContext } from '../distribution/ned/cli-policy';

test('CliRelay + SidecarProxy enforce client token isolation, location scoping, command expansion, and SSE streaming', async t => {
  const cwdA = path.resolve('/tmp/ned-wt-a');
  const cwdB = path.resolve('/tmp/ned-wt-b');
  const received: Array<{ method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string }> = [];

  const backend = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    received.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });

    if (req.url?.startsWith('/api/location')) {
      const parsed = new URL(req.url, 'http://127.0.0.1');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ directory: parsed.searchParams.get('location[directory]') }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { id: 'sess-created-1' } }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/session/sess-created-1/fork') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { id: 'sess-forked-2' } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        data: [
          { id: 'sess-a', location: { directory: cwdA } },
          { id: 'sess-b', location: { directory: cwdB } },
        ],
        cursor: {},
      }));
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/command')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        location: { directory: cwdA },
        data: [{ name: 'compact', description: 'Compact session' }],
      }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/session/sess-created-1/prompt') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, echoed: JSON.parse(body) }));
      return;
    }
    if (req.method === 'PUT' && req.url === '/api/session/sess-created-1/environment') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ saved: JSON.parse(body) }));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/event') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"type":"server.connected","data":{}}\n\n');
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>(resolve => backend.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => backend.close(() => resolve())));
  const backendPort = (backend.address() as any).port;

  const clientA: CliClientContext = {
    clientId: 'client-a',
    clientToken: 'tok-a-secret',
    cwd: cwdA,
    pid: 1234,
    clientKind: 'tui',
    policy: { origin: 'cli', clientId: 'client-a', readOnly: false, disableSubagents: false, disableMemory: false, nonInteractive: false },
    sessions: new Set<string>(),
  };
  const createdSessions: string[] = [];
  const preparedTexts: string[] = [];

  const cliHooks: CliProxyHooks = {
    resolveClient: token => (token === clientA.clientToken ? clientA : undefined),
    listCommands: async () => [{ name: 'skill-demo', description: '프로젝트 · demo skill' }],
    onSessionCreated: (id, client) => { client.sessions.add(id); createdSessions.push(id); },
    ensureSessionAccess: async (id, client) => (client.sessions.has(id) ? 'allowed' : 'denied'),
    preparePrompt: async (_id, _client, body) => { preparedTexts.push(String(body.text ?? '')); },
    expandCommand: async (_id, _client, name, args) => (name === 'skill-demo' ? `EXPANDED:${name}:${args}` : undefined),
    onSessionMode: () => {},
    onSessionDeleted: () => {},
  };

  const proxy = new SidecarProxy({ url: `http://127.0.0.1:${backendPort}`, password: 'pw' }, undefined, cliHooks);
  const proxyCreds = await proxy.start();
  t.after(() => proxy.close());

  const relay = new CliRelay({ targetUrl: proxyCreds.url, clientToken: clientA.clientToken, password: proxyCreds.password });
  const relayUrl = await relay.start();
  t.after(() => relay.close());

  const authHeader = 'Basic ' + Buffer.from('opencode:pw').toString('base64');

  // 1. Invalid token directly against SidecarProxy -> 403
  const badTok = await fetch(proxyCreds.url + '/api/location', {
    headers: { Authorization: authHeader, 'X-Ned-Client-Token': 'wrong-token' },
  });
  assert.equal(badTok.status, 403);

  // 2. GET /api/location without query defaults to clientA.cwd, and strips X-Ned-Client-Token upstream
  const loc = await fetch(relayUrl + '/api/location', { headers: { Authorization: authHeader } });
  assert.equal(loc.status, 200);
  assert.equal((await loc.json() as any).directory, cwdA);
  assert.equal(received.at(-1)?.headers['x-ned-client-token'], undefined);

  // 3. GET /api/location for another worktree -> 403
  const foreignLoc = await fetch(relayUrl + '/api/location?location[directory]=' + encodeURIComponent(cwdB), {
    headers: { Authorization: authHeader },
  });
  assert.equal(foreignLoc.status, 403);

  // 4. POST /api/session defaults location.directory and binds session; foreign directory -> 403
  const foreignCreate = await fetch(relayUrl + '/api/session', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ location: { directory: cwdB } }),
  });
  assert.equal(foreignCreate.status, 403);

  const created = await fetch(relayUrl + '/api/session', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(created.status, 200);
  assert.deepEqual(createdSessions, ['sess-created-1']);

  // 5. POST /api/session/:id/fork also binds forked session
  const forked = await fetch(relayUrl + '/api/session/sess-created-1/fork', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(forked.status, 200);
  assert.deepEqual(createdSessions, ['sess-created-1', 'sess-forked-2']);

  // 6. GET /api/session filters out other worktree sessions
  const list = await fetch(relayUrl + '/api/session', { headers: { Authorization: authHeader } });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json() as any).data.map((s: any) => s.id), ['sess-a']);

  // 7. GET /api/command merges /skill-demo; POST /api/session/:id/command expands /skill-demo into prompt, blocks others
  const cmds = await fetch(relayUrl + '/api/command', { headers: { Authorization: authHeader } });
  assert.equal(cmds.status, 200);
  const cmdNames = (await cmds.json() as any).data.map((c: any) => c.name);
  assert.ok(cmdNames.includes('skill-demo'));

  const blockedCmd = await fetch(relayUrl + '/api/session/sess-created-1/command', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'shell-exec', arguments: 'whoami' }),
  });
  assert.equal(blockedCmd.status, 403);

  const skillCmd = await fetch(relayUrl + '/api/session/sess-created-1/command', {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'skill-demo', arguments: 'check this' }),
  });
  assert.equal(skillCmd.status, 200);
  assert.equal((await skillCmd.json() as any).echoed.text, 'EXPANDED:skill-demo:check this');
  assert.ok(preparedTexts.includes('EXPANDED:skill-demo:check this'));

  // 8. POST /api/worktree and POST /api/location/reload blocked
  assert.equal((await fetch(relayUrl + '/api/worktree', { method: 'POST', headers: { Authorization: authHeader, 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(relayUrl + '/api/location/reload', { method: 'POST', headers: { Authorization: authHeader } })).status, 403);

  // 9. PUT /api/session/:id/environment strips dangerous env vars
  const envPut = await fetch(relayUrl + '/api/session/sess-created-1/environment', {
    method: 'PUT',
    headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ variables: { TERM: 'xterm-256color', OPENCODE_PASSWORD: 'leak', NODE_OPTIONS: '--require=evil' } }),
  });
  assert.equal(envPut.status, 200);
  assert.deepEqual((await envPut.json() as any).saved.variables, { TERM: 'xterm-256color' });

  // 10. SSE streams cleanly
  const sse = await fetch(relayUrl + '/api/event', { headers: { Authorization: authHeader } });
  assert.equal(sse.status, 200);
  assert.match(await sse.text(), /server\.connected/);
});
