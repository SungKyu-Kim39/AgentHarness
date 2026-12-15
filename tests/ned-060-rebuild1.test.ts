import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyTextEdits, formatNumberedRead, matchGlob } from '../src/main/files';
import { HostTools, hostTools } from '../distribution/host-tools';
import { truncateTerminalOutput } from '../distribution/terminal-jobs';
import { NativeRuntime, engineConfiguration } from '../distribution/native-control';
import { ModelGateway } from '../src/main/model-gateway';
import { Redactor } from '../src/main/config';
import { configSchema } from '../src/shared/contracts';
import { contextualToolGuidance, hideUnrequestedTools, methodologyRequested } from '../src/main/skill-routing';

test('0.6.0-rebuild1: sessionRequest, fetchAllSessionMessages, and previousSessionAnchor succeed past 100 assistant messages without violating OpenCode 2.4.4 cursor+order rule', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-r1-pagination-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const resources = path.join(root, 'resources');
  const project = path.join(root, 'project');
  await Promise.all([data, resources, project].map(dir => mkdir(dir, { recursive: true })));
  await writeFile(path.join(project, 'demo.ts'), 'export const value = 1;\n');

  // Build 1 user message followed by 150 assistant messages (replicating Round-5 autonomous worker).
  const allAsc: Array<{ id: string; type: string; text?: string }> = [
    { id: 'msg_user_initial', type: 'user', text: 'Round 5 결함 수정 및 테스트 완료해줘' },
    ...Array.from({ length: 150 }, (_, idx) => ({
      id: `msg_asst_${String(idx + 1).padStart(3, '0')}`,
      type: 'assistant',
      text: `step ${idx + 1}`,
    })),
  ];

  let rejectTypeFilter = false;
  const observedQueries: string[] = [];
  let cursorOrderViolations = 0;

  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (parsed.pathname.endsWith('/message')) {
      observedQueries.push(parsed.search);
      const cursor = parsed.searchParams.get('cursor');
      const orderParam = parsed.searchParams.get('order');
      const typeParam = parsed.searchParams.get('type');
      const limit = Number(parsed.searchParams.get('limit') ?? '50');
      // Exact OpenCode 2.4.4 MessageHandler invariant: cursor + order combined MUST return HTTP 400!
      if (cursor && orderParam !== null) {
        cursorOrderViolations++;
        res.writeHead(400).end(JSON.stringify({ _tag: 'InvalidCursorError', message: 'Cursor cannot be combined with order' }));
        return;
      }
      if (typeParam && rejectTypeFilter) {
        res.writeHead(400).end(JSON.stringify({ _tag: 'InvalidRequestError', message: 'type unsupported' }));
        return;
      }
      let order: 'asc' | 'desc' = orderParam === 'asc' ? 'asc' : 'desc';
      let startIndex = 0;
      if (cursor) {
        const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { order: 'asc' | 'desc'; offset: number };
        order = decoded.order;
        startIndex = decoded.offset;
      }
      const ordered = order === 'asc' ? allAsc : [...allAsc].reverse();
      const filtered = typeParam ? ordered.filter(item => item.type === typeParam) : ordered;
      const page = filtered.slice(startIndex, startIndex + limit);
      const nextOffset = startIndex + page.length;
      const next = nextOffset < filtered.length
        ? Buffer.from(JSON.stringify({ order, offset: nextOffset })).toString('base64url')
        : undefined;
      res.end(JSON.stringify({ data: page, cursor: { next } }));
      return;
    }
    if (parsed.pathname.startsWith('/api/session/')) {
      const sid = parsed.pathname.split('/').at(-1) ?? '';
      res.end(JSON.stringify({ data: { id: sid, agent: 'build', location: { directory: project } } }));
      return;
    }
    res.writeHead(404).end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const runtime = new NativeRuntime(
    data,
    resources,
    { isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: b => b.toString() },
    async () => true,
    async () => ({ approved: true, autoApproveRequest: false }),
  );
  t.after(async () => {
    await runtime.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  await runtime.initialize(configSchema.parse({ model: { baseUrl: address + '/v1', id: 'test', apiKey: 'synthetic' } }));
  runtime['backend'] = { url: address, password: 'fixture' };
  await runtime['subagents']!.recover();
  await runtime.authorizeProject(project);
  const canon = await runtime.canonicalProject(project);
  runtime.onSessionActivated('ses_round5', canon, 'build');

  // 1. Primary O(1) path with type=user resolves in 1 request and patch_file succeeds.
  const reqId = await runtime['sessionRequest']('ses_round5');
  assert.equal(reqId, 'msg_user_initial');
  assert.equal(cursorOrderViolations, 0);
  assert.ok(observedQueries.some(q => q.includes('type=user') && q.includes('limit=1')));

  const patchRes = JSON.parse(await runtime['tools']!.call('patch_file', {
    path: 'demo.ts',
    edits: [{ oldText: 'export const value = 1;', newText: 'export const value = 2;' }],
  }, 'ses_round5'));
  assert.equal(patchRes.status, 'applied');
  assert.equal(await readFile(path.join(project, 'demo.ts'), 'utf8'), 'export const value = 2;\n');

  // 2. Legacy/fallback path when server rejects ?type=user with HTTP 400:
  // must paginate past 100 assistant messages WITHOUT ever combining cursor + order.
  rejectTypeFilter = true;
  const fallbackId = await runtime['sessionRequest']('ses_round5');
  assert.equal(fallbackId, 'msg_user_initial');
  assert.equal(cursorOrderViolations, 0);

  // 3. fetchAllSessionMessages across 151 messages (2 pages) must never combine cursor + order.
  rejectTypeFilter = false;
  const all = await runtime['fetchAllSessionMessages']('ses_round5');
  assert.equal(all.messages.length, 151);
  assert.equal(cursorOrderViolations, 0);

  // 4. previousSessionAnchor recovers initial user prompt even after 150 assistant messages.
  const anchor = await runtime['previousSessionAnchor']('ses_round5');
  assert.equal(anchor, 'Round 5 결함 수정 및 테스트 완료해줘');
  assert.equal(cursorOrderViolations, 0);
});

test('0.6.0-rebuild1: read_file, search_text, list_files, patch_file fuzzy passes, and concise propose_edit', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-r1-tools-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const project = path.join(root, 'project');
  await mkdir(data, { recursive: true });
  await mkdir(path.join(project, 'src/core'), { recursive: true });
  await mkdir(path.join(project, 'docs'), { recursive: true });

  const manyLines = Array.from({ length: 30 }, (_, i) => `line_${i + 1}: const item${i + 1} = ${i + 1};`).join('\n') + '\n';
  await writeFile(path.join(project, 'src/core/calc.ts'), manyLines);
  await writeFile(
    path.join(project, 'src/core/parser.cpp'),
    'int parseHeader(int x) {\r\n    if (x < 0) {   \r\n        return -1;\r\n    }\r\n    return x * 2;\r\n}\r\n',
  );
  await writeFile(path.join(project, 'docs/readme.md'), '# Calc Guide\nparseHeader is documented here.\n');

  const host = new HostTools(data, root, {
    project: async () => project,
    approve: async () => true,
    approveEdit: async () => ({ approved: true, autoApproveRequest: false }),
    knowledge: () => undefined,
    redactor: new Redactor(),
  });
  t.after(() => host.close());

  // matchGlob unit checks
  assert.equal(matchGlob('src/core/calc.ts', '*.ts'), true);
  assert.equal(matchGlob('src/core/calc.ts', 'src/**/*.{ts,cpp}'), true);
  assert.equal(matchGlob('docs/readme.md', 'src/**/*.{ts,cpp}'), false);

  // read_file with line numbers, offset/limit, and pagination hint
  const slice = await host.call('read_file', { path: 'src/core/calc.ts', offset: 11, limit: 5 }, 's1');
  assert.match(slice, /^11: line_11:/);
  assert.match(slice, /15: line_15:/);
  assert.doesNotMatch(slice, /16: line_16:/);
  assert.match(slice, /표시: 11~15줄 \/ 총 30줄.*offset=16, limit=5/);

  const rawRead = await host.call('read_file', { path: 'docs/readme.md', lineNumbers: false }, 's1');
  assert.equal(rawRead, '# Calc Guide\nparseHeader is documented here.');

  // formatNumberedRead enforces char budget cleanly
  const big = formatNumberedRead('a'.repeat(500) + '\n' + 'b'.repeat(500) + '\n', { maxChars: 600 });
  assert.match(big, /출력 크기 상한 도달/);

  // list_files with path, pattern, and limit
  const srcCpp = JSON.parse(await host.call('list_files', { path: 'src', pattern: '*.cpp' }, 's1'));
  assert.deepEqual(srcCpp, ['src/core/parser.cpp']);
  const limited = JSON.parse(await host.call('list_files', { limit: 1 }, 's1'));
  assert.equal(limited.truncated, true);
  assert.equal(limited.total, 3);
  assert.equal(limited.files.length, 1);
  await assert.rejects(host.call('list_files', { path: '../outside' }, 's1'), /허용되지 않는 경로/);

  // search_text with regex, glob, path, caseSensitive, and contextLines
  const regexRes = await host.call('search_text', {
    query: 'item(12|13)\\s*=\\s*\\d+',
    path: 'src/core',
    glob: '*.ts',
    regex: true,
    contextLines: 1,
  }, 's1');
  assert.match(regexRes, /검색 결과: 2건 \(1개 파일\)/);
  assert.match(regexRes, /src\/core\/calc\.ts-11- line_11:/);
  assert.match(regexRes, /src\/core\/calc\.ts:12: line_12:/);
  assert.match(regexRes, /src\/core\/calc\.ts:13: line_13:/);
  assert.match(regexRes, /src\/core\/calc\.ts-14- line_14:/);

  const ciRes = await host.call('search_text', { query: 'PARSEHEADER', caseSensitive: false, glob: '*.md' }, 's1');
  assert.match(ciRes, /docs\/readme\.md:2:/);
  await assert.rejects(host.call('search_text', { query: '[unclosed', regex: true }, 's1'), /올바르지 않은 정규식/);

  // patch_file fuzzy passes: trailing whitespace + uniform indentation shift while preserving CRLF
  const patched = applyTextEdits(
    'int parseHeader(int x) {\r\n    if (x < 0) {   \r\n        return -1;\r\n    }\r\n    return x * 2;\r\n}\r\n',
    [{ oldText: 'if (x < 0) {\n    return -1;\n}', newText: 'if (x <= 0) {\n    return 0;\n}' }],
  );
  assert.equal(
    patched.after,
    'int parseHeader(int x) {\r\n    if (x <= 0) {\r\n        return 0;\r\n    }\r\n    return x * 2;\r\n}\r\n',
  );
  // Ambiguous indentation-shifted match must STILL be rejected!
  assert.throws(
    () => applyTextEdits('  if (a) {\n    go();\n  }\n    if (a) {\n      go();\n    }\n', [{ oldText: 'if (a) {\n  go();\n}', newText: 'if (b) {\n  go();\n}' }]),
    /2곳에서 일치해 모호/,
  );

  // propose_edit returns concise metadata instead of echoing full before/after file bodies
  const editRes = JSON.parse(await host.call('propose_edit', { path: 'docs/readme.md', content: '# Updated\n' }, 's1'));
  assert.equal(editRes.status, 'applied');
  assert.equal(editRes.before, undefined);
  assert.equal(editRes.after, undefined);
  assert.equal(editRes.linesBefore, 3);
  assert.equal(editRes.linesAfter, 2);
  assert.ok(typeof editRes.snapshot === 'string' && editRes.snapshot.length > 0);
});

test('0.6.0-rebuild1: terminal output preserves both initial head errors and final tail summary', () => {
  const headErr = 'ERROR_ROOT_CAUSE_LINE_1: undefined symbol foo\n' + 'x'.repeat(8000);
  const middle = 'noise\n'.repeat(3000);
  const tailSummary = 'z'.repeat(8000) + '\nFINAL_EXIT_SUMMARY: 1 failed';
  const full = headErr + middle + tailSummary;
  const result = truncateTerminalOutput(full, false, headErr.slice(0, 6000), 16000, 6000);
  assert.equal(result.outputTruncated, true);
  assert.ok(result.output.includes('ERROR_ROOT_CAUSE_LINE_1'));
  assert.ok(result.output.includes('FINAL_EXIT_SUMMARY: 1 failed'));
  assert.match(result.output, /중간 출력.*생략/);

  // Even when OwnedCommand already ring-truncated past 160 KB, capturedHead still retains initial error.
  const ringTruncated = truncateTerminalOutput('tail_only_after_160kb\nFINAL_RESULT', true, 'FIRST_COMPILER_ERROR: syntax error at main.c:12', 16000, 6000);
  assert.equal(ringTruncated.outputTruncated, true);
  assert.ok(ringTruncated.output.includes('FIRST_COMPILER_ERROR: syntax error at main.c:12'));
  assert.ok(ringTruncated.output.includes('FINAL_RESULT'));
});

test('0.6.0-rebuild1: progressive tool disclosure slims ordinary debugging turns, discloses contextual families on demand, and pins turn prefix for KV cache stability', async t => {
  const allTools = hostTools.map(spec => ({ type: 'function', function: { name: 'ned_host_' + spec.name, description: spec.description, parameters: spec.inputSchema } }));

  // Ordinary bug-fix prompt: only lean 20 core coding tools (+ user_mcp_call before gateway strips it)
  const debugBody = { messages: [{ role: 'user', content: '코드 오류를 파악해서 보고서 작성하고 해결해봐' }], tools: [...allTools] };
  hideUnrequestedTools(debugBody, false, undefined, { hasConductor: false });
  const visible = debugBody.tools.map(item => item.function.name.replace(/^ned_host_/, '')).filter(name => name !== 'user_mcp_call');
  assert.equal(visible.length, 20);
  assert.ok(visible.includes('read_file') && visible.includes('search_text') && visible.includes('patch_file') && visible.includes('run_terminal'));
  assert.ok(!visible.includes('knowledge_search') && !visible.includes('inspect_python') && !visible.includes('inspect_build') && !visible.includes('read_methodology') && !visible.includes('desktop_snapshot'));
  assert.equal(contextualToolGuidance(visible), undefined);
  assert.equal(methodologyRequested(debugBody.messages), false);

  // Python prompt discloses Python tools & guidance
  const pyBody = { messages: [{ role: 'user', content: 'pytest 가상환경에서 패키지 오류 수정해줘' }], tools: [...allTools] };
  hideUnrequestedTools(pyBody, false, undefined, { hasConductor: false });
  const pyNames = pyBody.tools.map(item => item.function.name);
  assert.ok(pyNames.includes('ned_host_manage_python_venv') && pyNames.includes('ned_host_python_package_docs'));
  assert.match(contextualToolGuidance(pyNames) ?? '', /Python tools:/);

  // Conductor project automatically discloses read_methodology
  const condBody = { messages: [{ role: 'user', content: '함수 리팩터링해줘' }], tools: [...allTools] };
  hideUnrequestedTools(condBody, false, undefined, { hasConductor: true });
  assert.ok(condBody.tools.some(item => item.function.name === 'ned_host_read_methodology'));

  // System prompt stays lean (< 4500 bytes)
  const cfg = engineConfiguration(
    configSchema.parse({ model: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', id: 'm' } }),
    [{ provider: 'p', name: 'm', id: 'm', gateway: { baseUrl: 'http://127.0.0.1:1/v1', token: 't' } as any }],
    [],
    undefined,
    { url: 'http://127.0.0.1:2/mcp', token: 't' },
  );
  assert.ok(Buffer.byteLength(cfg.agents.build.system) < 4500, `agentSystem too large: ${Buffer.byteLength(cfg.agents.build.system)}`);

  // ModelGateway pins per-turn guidance so step 1 and step 2 of the same user turn receive byte-identical system messages & tools (KV prefix cache hit)
  const forwardedSystems: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    forwardedSystems.push(body.messages[0].content);
    res.setHeader('Content-Type', 'application/json');
    res.end('{"choices":[{"message":{"content":"ok"}}]}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;

  let skillContextCalls = 0;
  const gateway = new ModelGateway(
    configSchema.parse({ model: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'k', id: 'test' } }),
    {},
    undefined,
    async () => { skillContextCalls++; return `GUIDANCE_CALL_${skillContextCalls}`; },
  );
  await gateway.start();
  t.after(() => gateway.close());

  const headers = { Authorization: 'Bearer ' + gateway.token, 'Content-Type': 'application/json', 'X-OpenCode-Session-Id': 'ses_cache' };
  const step1 = { model: 'test', messages: [{ role: 'system', content: 'Base' }, { role: 'user', content: '버그 조사해줘' }], tools: [allTools[1], allTools[2]] };
  const step2 = {
    model: 'test',
    messages: [
      { role: 'system', content: 'Base' },
      { role: 'user', content: '버그 조사해줘' },
      { role: 'assistant', content: '파일을 읽겠습니다.' },
      { role: 'tool', content: '1: const a = 1;' },
    ],
    tools: [allTools[1], allTools[2]],
  };
  const nextTurn = {
    model: 'test',
    messages: [...step2.messages, { role: 'assistant', content: '완료' }, { role: 'user', content: '이제 두 번째 질문' }],
    tools: [allTools[1], allTools[2]],
  };

  for (const payload of [step1, step2, nextTurn]) {
    const r = await fetch(gateway.baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(payload) });
    assert.equal(r.status, 200);
    await r.text();
  }
  assert.equal(skillContextCalls, 2, 'Step 2 of the same turn must reuse pinned turn guidance without recomputing');
  assert.equal(forwardedSystems[0], forwardedSystems[1], 'System prompt must be byte-identical across steps within the same turn');
  assert.notEqual(forwardedSystems[1], forwardedSystems[2], 'New user turn must refresh turn guidance');
});
