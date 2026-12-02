import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configSchema, resolveConfiguredModel } from '../src/shared/contracts';
import { ModelGateway, type ModelActivityEvent } from '../src/main/model-gateway';
import { Subagents } from '../distribution/subagents';

const compactionPrompt =
  'You MUST summarize the conversation above into a structured summary.\n## Next Move\n## Relevant Files\nDo not continue the task or call tools.';

test('configSchema validates compaction.model and subagents.roles against registered providers', () => {
  const valid = configSchema.parse({
    schemaVersion: 2,
    model: { providerID: 'main', model: 'glm-5-3' },
    providers: {
      main: {
        name: '주 모델',
        settings: { baseURL: 'https://glm.internal.example/v1', apiKey: 'key-main' },
        models: {
          'glm-5-3': { name: 'GLM-5.3 Max', modelID: 'GLM-5.3-Max', limit: { context: 131072, output: 8192 } },
        },
      },
      fast: {
        name: '보조 모델',
        settings: { baseURL: 'https://qwen.internal.example/v1', apiKey: 'key-fast' },
        models: {
          'qwen-flash': { name: 'Qwen3.8 Flash', modelID: 'Qwen3.8-Flash-Next', limit: { context: 65536, output: 4096 } },
        },
      },
    },
    compaction: {
      model: 'fast/qwen-flash',
      maxOutputTokens: 8192,
      disableQwenThinking: true,
    },
    subagents: {
      roles: {
        research: 'fast/qwen-flash',
        goldfish: 'fast/qwen-flash',
        worker: 'main/glm-5-3',
      },
    },
  });

  const resolvedCompaction = resolveConfiguredModel(valid, valid.compaction?.model);
  assert.equal(resolvedCompaction?.id, 'Qwen3.8-Flash-Next');
  assert.equal(resolvedCompaction?.baseUrl, 'https://qwen.internal.example/v1');
  assert.equal(resolvedCompaction?.outputLimit, 4096);
  assert.equal(resolveConfiguredModel(valid, valid.subagents?.roles?.research)?.providerID, 'fast');
  assert.equal(resolveConfiguredModel(valid, valid.subagents?.roles?.worker)?.modelKey, 'glm-5-3');

  assert.throws(() => configSchema.parse({
    schemaVersion: 2,
    model: { providerID: 'main', model: 'glm-5-3' },
    providers: {
      main: {
        settings: { baseURL: 'https://glm.internal.example/v1', apiKey: 'key-main' },
        models: { 'glm-5-3': { modelID: 'GLM-5.3-Max' } },
      },
    },
    compaction: { model: 'missing/model' },
  }), /compaction\.model/);

  assert.throws(() => configSchema.parse({
    schemaVersion: 2,
    model: { providerID: 'main', model: 'glm-5-3' },
    providers: {
      main: {
        settings: { baseURL: 'https://glm.internal.example/v1', apiKey: 'key-main' },
        models: { 'glm-5-3': { modelID: 'GLM-5.3-Max' } },
      },
    },
    subagents: { roles: { research: 'missing/model' } },
  }), /subagents\.roles\.research/);
});

test('ModelGateway routes compaction summaries to compactionTarget and evaluates disableQwenThinking on the routed model', async t => {
  const mainRequests: Array<{ auth?: string; body: any }> = [];
  const compactRequests: Array<{ auth?: string; body: any }> = [];

  const mainServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    mainRequests.push({ auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(
      'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }) + '\n\n' +
      'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 1200, completion_tokens: 150, total_tokens: 1350 } }) + '\n\n' +
      'data: [DONE]\n\n',
    );
  });

  const compactServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    compactRequests.push({ auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'cmp-1',
      choices: [{ index: 0, message: { role: 'assistant', content: '## Objective\nDone\n## Next Move\nContinue' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 900, completion_tokens: 80, total_tokens: 980 },
    }));
  });

  await new Promise<void>(resolve => mainServer.listen(0, '127.0.0.1', resolve));
  await new Promise<void>(resolve => compactServer.listen(0, '127.0.0.1', resolve));
  const mainUrl = `http://127.0.0.1:${(mainServer.address() as any).port}/v1`;
  const compactUrl = `http://127.0.0.1:${(compactServer.address() as any).port}/v1`;

  const activities: ModelActivityEvent[] = [];
  const config = configSchema.parse({
    schemaVersion: 2,
    model: { baseUrl: mainUrl, apiKey: 'main-secret', id: 'GLM-5.3-Max' },
    compaction: { maxOutputTokens: 8192, retryOnLength: true, disableQwenThinking: true },
  });

  const gateway = new ModelGateway(
    config,
    {},
    undefined,
    undefined,
    8192,
    'ned',
    undefined,
    undefined,
    undefined,
    {
      compactionTarget: { baseUrl: compactUrl, apiKey: 'compact-secret', id: 'Qwen3.8-Flash-Next', outputLimit: 4096 },
      contextLimit: 131072,
      onActivity: event => activities.push(event),
    },
  );
  await gateway.start();

  t.after(async () => {
    await gateway.close();
    mainServer.closeAllConnections();
    compactServer.closeAllConnections();
    await new Promise<void>(resolve => mainServer.close(() => resolve()));
    await new Promise<void>(resolve => compactServer.close(() => resolve()));
  });

  // 1) Normal request goes to primary GLM server and reports SSE usage
  const normalRes = await fetch(gateway.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gateway.token}`, 'x-opencode-session-id': 'ses_main' },
    body: JSON.stringify({ model: 'GLM-5.3-Max', stream: true, messages: [{ role: 'user', content: 'hello' }] }),
  });
  assert.equal(normalRes.status, 200);
  await normalRes.text();
  assert.equal(mainRequests.length, 1);
  assert.equal(compactRequests.length, 0);
  assert.equal(mainRequests[0].auth, 'Bearer main-secret');
  assert.equal(mainRequests[0].body.model, 'GLM-5.3-Max');

  const normalCompleted = activities.find(event => !event.compacting && event.phase === 'completed');
  assert.equal(normalCompleted?.promptTokens, 1200);
  assert.equal(normalCompleted?.contextLimit, 131072);

  // 2) Compaction request routes to Qwen compaction server with disableQwenThinking applied
  const compactRes = await fetch(gateway.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gateway.token}`, 'x-opencode-session-id': 'ses_main' },
    body: JSON.stringify({
      model: 'GLM-5.3-Max',
      messages: [
        { role: 'user', content: 'previous discussion' },
        { role: 'user', content: compactionPrompt },
      ],
    }),
  });
  assert.equal(compactRes.status, 200);
  const compactPayload = await compactRes.json() as any;
  assert.match(compactPayload.choices[0].message.content, /## Objective/);
  assert.equal(mainRequests.length, 1);
  assert.equal(compactRequests.length, 1);
  assert.equal(compactRequests[0].auth, 'Bearer compact-secret');
  assert.equal(compactRequests[0].body.model, 'Qwen3.8-Flash-Next');
  assert.equal(compactRequests[0].body.max_tokens, 4096);
  assert.equal(compactRequests[0].body.reasoning_effort, 'none');
  assert.equal(compactRequests[0].body.chat_template_kwargs?.enable_thinking, false);
});

test('Subagents applies role-specific model overrides while preserving parent model fallback', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ned-role-subagents-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  const created: Array<{ id: string; agent: string; model: any }> = [];
  const subagents = new Subagents(
    root,
    async (route, body: any) => {
      if (route === '/api/session/root') {
        return { data: { id: 'root', model: { providerID: 'main', id: 'glm-5-3' } } };
      }
      if (route === '/api/session' && body) {
        created.push({ id: body.id, agent: body.agent, model: body.model });
        return { data: { id: body.id, parentID: body.parentID, agent: body.agent, model: body.model } };
      }
      if (route.endsWith('/message?limit=100&order=desc')) {
        return { data: [{ type: 'assistant', time: { completed: Date.now() }, content: [{ type: 'text', text: 'done' }] }] };
      }
      return { data: {} };
    },
    async () => root,
    async () => 'req_1',
    undefined,
    undefined,
    role => role === 'research' ? { providerID: 'fast', id: 'qwen-flash' } : undefined,
  );
  await subagents.load();
  await subagents.recover();

  const research = await subagents.spawn('root', {
    role: 'research',
    title: 'Investigate API',
    prompt: 'Check routes',
    writePaths: [],
  });
  const worker = await subagents.spawn('root', {
    role: 'worker',
    title: 'Edit file',
    prompt: 'Update file',
    writePaths: ['src/app.ts'],
  });
  await subagents.status('root', research.id, 2000);
  await subagents.status('root', worker.id, 2000);
  await subagents.close();

  const researchCreated = created.find(entry => entry.agent === 'ned-research');
  const workerCreated = created.find(entry => entry.agent === 'ned-worker');
  assert.deepEqual(researchCreated?.model, { providerID: 'fast', id: 'qwen-flash' });
  assert.deepEqual(workerCreated?.model, { providerID: 'main', id: 'glm-5-3' });
});
