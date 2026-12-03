import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { localStreamFetch } from '../src/main/local-stream-fetch';
import { ModelGateway } from '../src/main/model-gateway';
import { classifyModelHttpError } from '../src/main/model-http-error';
import { configSchema } from '../src/shared/contracts';

test('localStreamFetch forces Accept-Encoding: identity on loopback SSE requests', async t => {
  let receivedEncoding: string | undefined;
  const server = createServer((req, res) => {
    receivedEncoding = typeof req.headers['accept-encoding'] === 'string' ? req.headers['accept-encoding'] : undefined;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: {"ok":true}\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const fetcher = localStreamFetch(origin);
  const response = await fetcher(`${origin}/api/event`, { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'data: {"ok":true}\n\n');
  assert.equal(receivedEncoding, 'identity');
});

test('ModelGateway preserves context_length_exceeded wire code for HTTP 400 context-limit errors while keeping Korean LV_MODEL_HTTP message', async t => {
  let status = 400;
  let body = JSON.stringify({ error: { message: "This model's maximum context length is 32768 tokens.", type: 'invalid_request_error' } });
  const upstream = createServer(async (req, res) => {
    for await (const _ of req) {}
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(body);
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const port = (upstream.address() as { port: number }).port;
  const config = configSchema.parse({
    model: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'secret', id: 'test-model' },
  });
  const gateway = new ModelGateway(config);
  await gateway.start();
  t.after(() => gateway.close());

  const call = () => fetch(`${gateway.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gateway.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }),
  });

  // 1) Standard JSON context-limit 400 -> wire code context_length_exceeded + Korean message [LV_MODEL_HTTP]
  let res = await call();
  assert.equal(res.status, 400);
  let doc = await res.json() as { error: { code: string; message: string } };
  assert.equal(doc.error.code, 'context_length_exceeded');
  assert.match(doc.error.message, /입력 문맥 한도 초과.*\[LV_MODEL_HTTP\]/);

  // 2) Plain-text vLLM max_model_len 400 -> still classifies as context-limit & emits context_length_exceeded
  body = 'Requested tokens exceed max_model_len=65536';
  assert.equal(classifyModelHttpError(body).reason, 'context-limit');
  res = await call();
  assert.equal(res.status, 400);
  doc = await res.json() as { error: { code: string; message: string } };
  assert.equal(doc.error.code, 'context_length_exceeded');
  assert.match(doc.error.message, /\[LV_MODEL_HTTP\]/);

  // 3) HTTP 429 throttle must NOT be turned into context_length_exceeded
  status = 429;
  body = JSON.stringify({ error: { message: 'Rate limit exceeded: too many requests for context window' } });
  res = await call();
  assert.equal(res.status, 429);
  doc = await res.json() as { error: { code: string; message: string } };
  assert.equal(doc.error.code, 'LV_MODEL_HTTP');
});

test('bundled ACP bridge configures 64 MiB SSE event ceiling and maps SseError instead of dying', async () => {
  const resources = process.env.NED_TEST_RESOURCES;
  const bridge = resources ? path.join(resources, 'ned/agent.cjs') : path.resolve('.cache/ned/app/agent.cjs');
  const requireBridge = process.env.NED_REQUIRE_ENGINE_TESTS === '1' || Boolean(resources);
  if (!requireBridge && !existsSync(bridge)) return;
  assert.ok(existsSync(bridge), `Required Ned ACP bridge missing: ${bridge}`);
  const text = await readFile(bridge, 'utf8');
  assert.match(text, /maxEventSize:\s*(?:64 \* 1024 \* 1024|67108864)/, 'ACP bridge must raise SSE maxEventSize to 64 MiB');
  assert.match(text, /\.cause\.name === "SseError"/, 'ACP bridge must classify SseError instead of throwing an unhandled defect');
});
