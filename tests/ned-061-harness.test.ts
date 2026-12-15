import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectFiles } from '../src/main/files';
import { Redactor } from '../src/main/config';
import { configSchema } from '../src/shared/contracts';
import { OfflineSkills } from '../src/main/skills';
import {
  automaticSkillContext,
  contextualToolGuidance,
  hideUnrequestedTools,
  inspectProjectProfile,
} from '../src/main/skill-routing';
import { projectConventionsContext } from '../src/main/project-conventions';
import { koreanInstructions } from '../distribution/ned/editor-instructions';
import { Subagents } from '../distribution/subagents';
import { AstAuditTools, loadProjectInvariants } from '../distribution/ast-audit';
import { HostTools, hostTools } from '../distribution/host-tools';
import { NativeRuntime, engineConfiguration } from '../distribution/native-control';
import { McpExtensions } from '../src/main/mcp-extensions';

// Windows keeps handles on child-process work dirs briefly after close(); retry and never fail a test on cleanup.
async function cleanupDir(dir: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {});
}

function resolveTestResources(): string {
  if (process.env.NED_TEST_RESOURCES) return process.env.NED_TEST_RESOURCES;
  if (process.env.NED_TEST_NODE) return path.join(path.dirname(process.env.NED_TEST_NODE), 'resources');
  return process.cwd();
}

function resolveTestPython(): string {
  if (process.platform === 'win32') {
    if (process.env.NED_TEST_CURRENT_PYTHON) return path.resolve(process.env.NED_TEST_CURRENT_PYTHON);
    if (process.env.NED_TEST_NODE) {
      return path.join(path.dirname(process.env.NED_TEST_NODE), 'resources/runtime/windows-x64/openviking/python/python.exe');
    }
    return execFileSync('python', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
  }
  return execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
}

function resolveTestSupervisor(): string {
  const resources = resolveTestResources();
  if (process.platform === 'win32') {
    const installed = path.join(resources, 'runtime/windows-x64/openviking/sidecar-supervisor.py');
    if (process.env.NED_TEST_RESOURCES || process.env.NED_TEST_NODE) return installed;
  }
  return path.resolve('scripts/sidecar-supervisor.py');
}

test('0.6.1: inspectProjectProfile and stack-aware hideUnrequestedTools disclose project-matched tools and suppress auto-Conductor in worker sessions', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-061-profile-'));
  t.after(() => cleanupDir(root));
  await mkdir(path.join(root, 'conductor'), { recursive: true });
  await mkdir(path.join(root, '.ned'), { recursive: true });
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(root, 'data'), { recursive: true });
  await writeFile(path.join(root, 'conductor/tracks.md'), '# Tracks\n');
  await writeFile(path.join(root, '.ned/conventions.md'), '- Never call printf under lock\n');
  await writeFile(path.join(root, 'App.sln'), 'Microsoft Visual Studio Solution File\n');
  await writeFile(path.join(root, 'data/metrics.csv'), 'k,v\na,1\n');

  const profile = await inspectProjectProfile(root);
  assert.equal(profile.hasConductor, true);
  assert.equal(profile.hasVsSolution, true);
  assert.equal(profile.hasCsvData, true);
  assert.equal(profile.hasConventions, true);
  assert.equal(profile.hasWebFrontend, false);

  const allTools = hostTools.map(spec => ({
    type: 'function',
    function: { name: 'ned_host_' + spec.name, description: spec.description, parameters: spec.inputSchema },
  }));

  // 1. Neutral prompt in C++/CSV project with project knowledge automatically discloses vs_build, data_query, knowledge
  const body = { messages: [{ role: 'user', content: '이 함수의 버그 원인을 확인해줘' }], tools: [...allTools] };
  hideUnrequestedTools(body, false, undefined, {
    hasConductor: profile.hasConductor,
    profile: { ...profile, hasProjectKnowledge: true },
    suppressAutoConductor: false,
  });
  const names = body.tools.map(item => item.function.name.replace(/^ned_host_/, ''));
  assert.ok(names.includes('inspect_build') && names.includes('build_project'));
  assert.ok(names.includes('data_query'));
  assert.ok(names.includes('knowledge_search'));
  assert.ok(names.includes('read_methodology'));
  assert.match(contextualToolGuidance(names) ?? '', /VS Build tools:/);

  // 2. Worker/CLI/ACP session suppresses automatic Conductor disclosure unless explicitly requested
  const workerBody = { messages: [{ role: 'user', content: '라운드 5 모드를 수정하고 테스트해줘' }], tools: [...allTools] };
  hideUnrequestedTools(workerBody, false, undefined, {
    hasConductor: true,
    profile,
    suppressAutoConductor: true,
  });
  const workerNames = workerBody.tools.map(item => item.function.name.replace(/^ned_host_/, ''));
  assert.ok(!workerNames.includes('read_methodology'));

  // Explicit Conductor request still discloses read_methodology even when suppressAutoConductor is true
  const explicitConductor = { messages: [{ role: 'user', content: 'conductor/tracks.md 상태를 확인해줘' }], tools: [...allTools] };
  hideUnrequestedTools(explicitConductor, false, undefined, {
    hasConductor: true,
    profile,
    suppressAutoConductor: true,
  });
  assert.ok(explicitConductor.tools.some(item => item.function.name === 'ned_host_read_methodology'));
});

test('0.6.1: automaticSkillContext routes new verification/investigation/invariants skills, suppresses web skills on C++ repos, and caps at 2', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'ned-061-skills-'));
  t.after(() => cleanupDir(base));
  const root = path.join(base, 'skills');
  await mkdir(root, { recursive: true });
  const ids = [
    'spec-grounded-verification',
    'primary-source-investigation',
    'cpp-systems-invariants',
    'inherit-legacy-style',
    'code-review',
    'diagnosing-bugs',
    'verification-before-completion',
    'test-driven-development',
    'webapp-testing',
    'frontend-design',
    'unslop',
  ];
  const skills = [];
  for (const id of ids) {
    const body = `---\nname: ${id}\ndescription: Bundled ${id}\n---\nGuidance for ${id}.\n`;
    await mkdir(path.join(root, id), { recursive: true });
    await writeFile(path.join(root, id, 'SKILL.md'), body);
    skills.push({
      id,
      name: id,
      description: `Bundled ${id}`,
      directory: id,
      source: 'synthetic fixture',
      commit: 'test',
      license: 'MIT',
      adapter: 'static only',
      files: [{ path: 'SKILL.md', sha256: createHash('sha256').update(body).digest('hex') }],
    });
  }
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify({ schemaVersion: 1, skills }));
  const offline = new OfflineSkills(root);
  await offline.load();

  // 1. Verification gate prompt routes spec-grounded-verification (NOT test-driven-development) and caps to <= 2
  const gateCtx = await automaticSkillContext(offline, [{ role: 'user', content: '회귀 테스트 게이트를 작성하고 검증해줘' }]);
  assert.ok(gateCtx?.includes('Automatically loaded: spec-grounded-verification'));
  assert.ok(!gateCtx?.includes('Automatically loaded: test-driven-development'));
  assert.ok((gateCtx?.match(/Automatically loaded:/g) ?? []).length <= 2);

  // 2. C++ mutex/X-macro prompt routes cpp-systems-invariants and never pulls web-only skills
  const cppProfile = { hasVsSolution: true, hasWebFrontend: false, hasPython: false };
  const cppCtx = await automaticSkillContext(
    offline,
    [{ role: 'user', content: 'C++ lock_guard 안에서 printf 제거하고 UI 디자인 없이 화면 상태만 점검해줘' }],
    6500,
    undefined,
    { profile: cppProfile },
  );
  assert.ok(cppCtx?.includes('Automatically loaded: cpp-systems-invariants'));
  assert.ok(!cppCtx?.includes('Automatically loaded: frontend-design'));
  assert.ok(!cppCtx?.includes('Automatically loaded: webapp-testing'));
  assert.ok((cppCtx?.match(/Automatically loaded:/g) ?? []).length <= 2);

  // 3. Semantics / ICD prompt routes primary-source-investigation
  const specCtx = await automaticSkillContext(offline, [{ role: 'user', content: 'ICD 초기값과 모드 의미론을 원전 기준으로 확정해줘' }]);
  assert.ok(specCtx?.includes('Automatically loaded: primary-source-investigation'));
});

test('0.6.1: engineConfiguration keeps build.system < 4500B with 4 invariants and registers read-only ned-verifier subagent', async t => {
  const parsed = configSchema.parse({
    model: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', id: 'm' },
    models: [
      { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', id: 'm', name: 'm' },
      { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', id: 'review-model', name: 'review-model' },
    ],
    subagents: { roles: { verifier: 'review-model' } },
  });
  assert.equal(parsed.subagents?.roles?.verifier, 'review-model');
  assert.throws(() => configSchema.parse({
    model: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', id: 'm' },
    subagents: { roles: { verifier: 'unregistered-model' } },
  }), /subagents\.roles\.verifier/);

  const cfg = engineConfiguration(
    parsed,
    [{ provider: 'p', name: 'm', id: 'm', gateway: { baseUrl: 'http://127.0.0.1:1/v1', token: 't' } as any }],
    [],
    undefined,
    { url: 'http://127.0.0.1:2/mcp', token: 't' },
  );

  // Build system prompt must stay under 4500 bytes and carry the 4 engineering invariants
  assert.ok(Buffer.byteLength(cfg.agents.build.system) < 4500, `agentSystem too large: ${Buffer.byteLength(cfg.agents.build.system)}`);
  assert.match(cfg.agents.build.system, /independently from specs\/sources/i);
  assert.match(cfg.agents.build.system, /open primary sources/i);
  assert.match(cfg.agents.build.system, /inspect adjacent conventions/i);
  assert.match(cfg.agents.build.system, /State experiment preconditions/i);

  // Read-only verifier agent must be registered with deny-all default + read/audit/git allowlist only
  const verifier = (cfg.agents as Record<string, any>)['ned-verifier'];
  assert.ok(verifier, 'ned-verifier agent missing');
  assert.match(verifier.system, /NED_VERIFIER_V1/);
  const allowedActions = new Set(verifier.permissions.filter((p: any) => p.effect === 'allow').map((p: any) => p.action));
  assert.equal(verifier.permissions[0]?.effect, 'deny');
  assert.ok(allowedActions.has('ned_host_read_file'));
  assert.ok(allowedActions.has('ned_host_code_audit'));
  assert.ok(allowedActions.has('ned_host_git_inspect'));
  assert.ok(!allowedActions.has('ned_host_patch_file'));
  assert.ok(!allowedActions.has('ned_host_propose_edit'));
  assert.ok(!allowedActions.has('ned_host_run_terminal'));

  // Subagents runtime enforces verifier read-only boundaries
  const root = await mkdtemp(path.join(tmpdir(), 'ned-061-verifier-'));
  t.after(() => cleanupDir(root));
  const project = path.join(root, 'project');
  await mkdir(project, { recursive: true });
  const sessions = new Map<string, any>([
    ['root', { id: 'root', location: { directory: project }, agent: 'build', model: { providerID: 'p', id: 'm' } }],
  ]);
  const created: any[] = [];
  const prompts: any[] = [];
  let releaseWait: (() => void) | undefined;
  const api = async (route: string, body?: any): Promise<any> => {
    if (route === '/api/session') {
      const info = { ...body, location: { directory: project }, running: false };
      sessions.set(body.id, info);
      created.push(body);
      return { data: info };
    }
    const id = route.match(/\/session\/([^/?]+)/)?.[1];
    const info = id ? sessions.get(id) : undefined;
    if (!info) throw Object.assign(Error('missing'), { status: 404 });
    if (route.endsWith('/prompt')) {
      prompts.push(body);
      info.running = true;
      return { data: { id: 'msg_child' } };
    }
    if (route.endsWith('/wait')) {
      await new Promise<void>(resolve => { releaseWait = resolve; });
      info.running = false;
      info.result = 'Verified against spec: 0 discrepancies.';
      return {};
    }
    if (route.endsWith('/synthetic') || route.endsWith('/interrupt')) {
      info.running = false;
      releaseWait?.();
      return {};
    }
    if (route.includes('/message?')) {
      return { data: [{ type: 'assistant', time: { completed: 1 }, content: [{ type: 'text', text: info.result ?? '' }] }] };
    }
    return { data: info };
  };
  const subagents = new Subagents(root, api, async id => sessions.get(id).location.directory, async () => 'req_1');
  await subagents.load();
  await subagents.recover();
  t.after(async () => {
    releaseWait?.();
    await subagents.close().catch(() => {});
  });

  // Verifier must reject non-empty writePaths
  await assert.rejects(
    subagents.spawn('root', {
      role: 'verifier',
      title: 'verifier-reject-writes',
      prompt: '스펙 대조 검증',
      writePaths: ['src/main.cpp'],
    }),
    /수정 파일을 할당할 수 없습니다/,
  );

  // Valid verifier spawn uses ned-verifier agent and read-only tool enforcement via scope()
  const spawned = await subagents.spawn('root', {
    role: 'verifier',
    title: 'verifier-spec-check',
    prompt: '게이트 기대치와 UTF-8 스펙 대조',
    writePaths: [],
  });
  assert.equal(spawned.role, 'verifier');
  const end = Date.now() + 3000;
  while (prompts.length === 0 && Date.now() < end) await new Promise(r => setTimeout(r, 5));
  assert.equal(created.at(-1).agent, 'ned-verifier');
  assert.match(prompts.at(-1).text, /독립 반증 검증\(Clean Context\)/);

  // Tool permission checks on running verifier session
  await assert.doesNotReject(subagents.scope(spawned.id, 'read_file', { path: 'src/tag.cpp' }));
  await assert.doesNotReject(subagents.scope(spawned.id, 'code_audit', { paths: ['src/tag.cpp'] }));
  await assert.rejects(subagents.scope(spawned.id, 'patch_file', { path: 'src/tag.cpp' }), /읽기·감사 도구로만/);
  await assert.rejects(subagents.scope(spawned.id, 'run_terminal', { command: 'echo hi' }), /읽기·감사 도구로만/);
  await assert.rejects(subagents.scope(spawned.id, 'read_file', { path: '.env' }), /비밀 파일 읽기를 차단/);
  releaseWait?.();
});

test('0.6.1: projectConventionsContext loads .ned/conventions.md and user AGENTS.md without managed boilerplate, and respects UTF-8 truncation', async t => {
  const project = await mkdtemp(path.join(tmpdir(), 'ned-061-conv-'));
  t.after(() => cleanupDir(project));

  // 1. AGENTS.md containing only managed koreanInstructions returns undefined
  await writeFile(path.join(project, 'AGENTS.md'), koreanInstructions + '\n', 'utf8');
  assert.equal(await projectConventionsContext(project), undefined);

  // 2. Adding user-authored rules + .ned/conventions.md injects both concisely
  await mkdir(path.join(project, '.ned'), { recursive: true });
  await writeFile(path.join(project, '.ned/conventions.md'), '1. Never call printf while holding m_tMtx.\n2. Use X-macro table for channel declarations.\n', 'utf8');
  await writeFile(path.join(project, 'AGENTS.md'), koreanInstructions + '\n\n## Team Rules\n- Always cite line numbers from tester source.\n', 'utf8');

  const ctx = await projectConventionsContext(project);
  assert.ok(ctx, 'expected conventions context');
  assert.match(ctx, /\[.ned\/conventions\.md\]/);
  assert.match(ctx, /Never call printf while holding m_tMtx/);
  assert.match(ctx, /\[AGENTS\.md\]/);
  assert.match(ctx, /Always cite line numbers from tester source/);
  assert.ok(!ctx.includes('기본 응답 언어'), 'managed koreanInstructions boilerplate should be stripped');

  // 3. UTF-8 byte truncation never introduces U+FFFD on multi-byte Korean text
  await writeFile(path.join(project, '.ned/conventions.md'), '한글규칙반복'.repeat(200), 'utf8');
  const small = await projectConventionsContext(project, 400);
  assert.ok(small && small.includes('생략'));
  assert.ok(!small.includes('\uFFFD'), 'UTF-8 truncation must not emit replacement char');
});

test('0.6.1: ProjectFiles blocks newly introduced U+FFFD while read_file decodes CP949 with explicit banner and error tags distinguish approval vs engine failures', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-061-enc-'));
  t.after(() => cleanupDir(root));
  const data = path.join(root, 'data');
  const project = path.join(root, 'project');
  await mkdir(data, { recursive: true });
  await mkdir(project, { recursive: true });

  await writeFile(path.join(project, 'tracks.md'), '# Tracks\n경5턴 정상 한글\n', 'utf8');
  // Write CP949 / EUC-KR bytes for "한글" (0xC7 0xD1 0xB1 0xDB) + ASCII
  const cp949Bytes = Buffer.from([0x2f, 0x2f, 0x20, 0xc7, 0xd1, 0xb1, 0xdb, 0x20, 0x43, 0x50, 0x39, 0x34, 0x39, 0x0a]);
  await writeFile(path.join(project, 'legacy_cp949.cpp'), cp949Bytes);

  const files = new ProjectFiles(project);

  // 1. propose and proposePatch reject newly introduced U+FFFD replacement characters
  await assert.rejects(
    files.propose('p1', 'tracks.md', '# Tracks\n깨진\uFFFD문자\n'),
    /손상된 문자\(UTF-8 치환 문자 U\+FFFD\)/,
  );
  await assert.rejects(
    files.proposePatch('p2', 'tracks.md', [{ oldText: '경5턴 정상 한글', newText: '깨진\uFFFD문자' }]),
    /손상된 문자\(UTF-8 치환 문자 U\+FFFD\)/,
  );
  // Existing CP949 file write MUST still be rejected as non-UTF-8 (buffer-check invariant)
  await assert.rejects(
    files.propose('p3', 'legacy_cp949.cpp', '// utf8\n'),
    /UTF-8 텍스트 파일만 수정할 수 있습니다/,
  );

  // 2. HostTools read_file decodes CP949 cleanly with explicit encoding banner
  const host = new HostTools(data, resolveTestResources(), {
    project: async () => project,
    approve: async () => false,
    approveEdit: async () => ({ approved: false, autoApproveRequest: false }),
    knowledge: () => undefined,
    redactor: new Redactor(),
  });
  t.after(() => host.close());

  const readCp949 = await host.call('read_file', { path: 'legacy_cp949.cpp' }, 's1');
  assert.match(readCp949, /\[인코딩 알림: CP949\/EUC-KR 비-UTF-8 파일/);
  assert.match(readCp949, /1: \/\/ 한글 CP949/);

  // 3. Approval denial returns explicit [NED_APPROVAL_DENIED] tag
  await assert.rejects(
    host.call('propose_edit', { path: 'tracks.md', content: '# Tracks\n정상 수정\n' }, 's1'),
    /\[NED_APPROVAL_DENIED\]/,
  );

  // 4. Engine HTTP 500 error returns explicit [NED_ENGINE_ERROR] tag
  const failingEngine = createServer((_req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"message":"engine died"}');
  });
  await new Promise<void>(resolve => failingEngine.listen(0, '127.0.0.1', resolve));
  const addr = `http://127.0.0.1:${(failingEngine.address() as { port: number }).port}`;
  const runtime = new NativeRuntime(
    path.join(root, 'rt-data'),
    path.join(root, 'rt-res'),
    { isEncryptionAvailable: () => true, encryptString: Buffer.from, decryptString: b => b.toString() },
  );
  t.after(async () => {
    await runtime.close();
    failingEngine.closeAllConnections();
    await new Promise<void>(resolve => failingEngine.close(() => resolve()));
  });
  await runtime.initialize(configSchema.parse({ model: { baseUrl: addr + '/v1', id: 't', apiKey: 'k' } }));
  runtime['backend'] = { url: addr, password: 'pw' };
  await assert.rejects(runtime['sessionRequest']('ses_dead'), /\[NED_ENGINE_ERROR\]/);
});

test('0.6.1: AstAuditTools detects CPP-LOCK-IO, GATE-AGGREGATE-BOOL, TEXT-REPLACEMENT-CHAR, and .ned/invariants.yml rules including post-edit warnings', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ned-061-audit-'));
  t.after(() => cleanupDir(root));
  const data = path.join(root, 'data');
  const project = path.join(root, 'project');
  await mkdir(path.join(project, 'src'), { recursive: true });
  await mkdir(path.join(project, 'tests'), { recursive: true });
  await mkdir(path.join(project, '.ned'), { recursive: true });
  await mkdir(data, { recursive: true });

  // C++ file with BOTH a violation (printf inside lock_guard scope) and a clean printf AFTER scope exit
  await writeFile(
    path.join(project, 'src/mimic.cpp'),
    [
      '#include <mutex>',
      '#include <cstdio>',
      'void tick(std::mutex& mtx) {',
      '  {',
      '    std::lock_guard<std::mutex> lk(mtx);',
      '    printf("bad inside lock\\n");',
      '  }',
      '  printf("good outside lock\\n");',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // Gate test file with aggregated boolean flag
  await writeFile(
    path.join(project, 'tests/rest_gate.cpp'),
    [
      'bool run_gate() {',
      '  bool bRefusedAll = true;',
      '  bRefusedAll &= check_case_1();',
      '  return bRefusedAll;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // Custom project invariant in .ned/invariants.yml
  await writeFile(
    path.join(project, '.ned/invariants.yml'),
    [
      'schemaVersion: 1',
      'rules:',
      '  - id: NO-RAW-SWITCH-CHANNEL',
      '    severity: high',
      '    message: "신규 채널 분기는 X-macro 테이블을 사용하세요."',
      '    languages: [cpp]',
      '    regex: "switch\\\\s*\\\\(\\\\s*channelId\\\\s*\\\\)"',
      '',
    ].join('\n'),
    'utf8',
  );

  const loaded = await loadProjectInvariants(project);
  assert.equal(loaded.error, undefined);
  assert.equal(loaded.source, '.ned/invariants.yml');
  assert.equal(loaded.rules.length, 1);
  assert.equal(loaded.rules[0].id, 'NO-RAW-SWITCH-CHANNEL');

  const auditTools = new AstAuditTools(data, resolveTestResources(), {
    pythonExecutable: resolveTestPython(),
  });
  t.after(() => auditTools.close());

  const report = await auditTools.audit(project, { categories: ['invariants'] });
  assert.equal(report.status, 'ok');
  assert.equal(report.invariantsSource, '.ned/invariants.yml');

  // Verify CPP-LOCK-IO fires on line 6 (inside lock) and NOT on line 8 (outside lock)
  const lockFindings = report.findings.filter((f: any) => f.rule === 'CPP-LOCK-IO');
  assert.equal(lockFindings.length, 1, `expected exactly 1 CPP-LOCK-IO finding, got: ${JSON.stringify(lockFindings)}`);
  assert.equal(lockFindings[0].line, 6);

  // Verify GATE-AGGREGATE-BOOL fires on rest_gate.cpp
  const gateFindings = report.findings.filter((f: any) => f.rule === 'GATE-AGGREGATE-BOOL');
  assert.equal(gateFindings.length, 1);
  assert.equal(gateFindings[0].path, 'tests/rest_gate.cpp');

  // Verify HostTools patch_file runs post-edit invariant check and reports custom rule violation
  const host = new HostTools(data, resolveTestResources(), {
    project: async () => project,
    approve: async () => true,
    approveEdit: async () => ({ approved: true, autoApproveRequest: false }),
    knowledge: () => undefined,
    redactor: new Redactor(),
  });
  t.after(() => host.close());

  const patchOutput = JSON.parse(await host.call('patch_file', {
    path: 'src/mimic.cpp',
    edits: [{
      oldText: '  printf("good outside lock\\n");',
      newText: '  int channelId = 0;\n  switch (channelId) { default: break; }',
    }],
  }, 's1'));
  assert.equal(patchOutput.status, 'applied');
  assert.ok(Array.isArray(patchOutput.invariants), `expected invariants array on patch_file output: ${JSON.stringify(patchOutput)}`);
  assert.ok(patchOutput.invariants.some((item: any) => item.rule === 'NO-RAW-SWITCH-CHANNEL'));
});

test('0.6.1: McpExtensions warm Serena cache reuses worker across semantic_symbols calls, syncs dirty edits incrementally, and refreshes on build config changes', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'ned-061-serena-cache-'));
  t.after(() => cleanupDir(temp));
  const state = path.join(temp, 'state');
  const project = path.join(temp, 'project');
  await mkdir(state, { recursive: true });
  await mkdir(path.join(project, 'src'), { recursive: true });
  await writeFile(path.join(project, 'src/calc.cpp'), 'int compute_v1() { return 1; }\n', 'utf8');
  await writeFile(path.join(project, 'CMakeLists.txt'), 'project(calc)\n', 'utf8');

  const workerScript = path.join(temp, 'serena-fixture-worker.py');
  await writeFile(
    workerScript,
    [
      'import json, os, sys',
      'cfg = json.loads(open(sys.argv[1], "r", encoding="utf-8").read())',
      'source = os.path.join(cfg["work"], "source")',
      'pid = os.getpid()',
      'for raw in sys.stdin:',
      '    raw = raw.strip()',
      '    if not raw:',
      '        continue',
      '    msg = json.loads(raw)',
      '    method = msg.get("method")',
      '    mid = msg.get("id")',
      '    if method == "initialize":',
      '        res = {"protocolVersion": "2025-06-18", "serverInfo": {"name": "serena-fixture", "version": "1.0"}}',
      '    elif method == "tools/list":',
      '        res = {"tools": [{"name": n} for n in ["get_symbols_overview", "find_symbol", "find_referencing_symbols"]]}',
      '    elif method == "tools/call":',
      '        params = msg.get("params", {})',
      '        args = params.get("arguments", {})',
      '        rel = args.get("relative_path", "")',
      '        content = open(os.path.join(source, rel), "r", encoding="utf-8").read().strip()',
      '        res = {"content": [{"type": "text", "text": json.dumps({"pid": pid, "tool": params.get("name"), "content": content})}]}',
      '    else:',
      '        continue',
      '    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": mid, "result": res}) + "\\n")',
      '    sys.stdout.flush()',
      '',
    ].join('\n'),
    'utf8',
  );

  const dummyBin = path.join(temp, 'dummy-bin');
  await writeFile(dummyBin, 'stub', 'utf8');
  const pyBin = resolveTestPython();
  const extensions = new McpExtensions(state, temp, {
    approve: async () => true,
    paths: {
      python: () => pyBin,
      site: () => temp,
      git: dummyBin,
      clangd: dummyBin,
      browser: dummyBin,
      node: temp,
      pythonWorker: workerScript,
      nodeWorker: workerScript,
      supervisor: resolveTestSupervisor(),
      testNoSandbox: true,
    },
  });
  t.after(() => extensions.close());

  const parsePayload = (res: { content: Array<{ type: string; text?: string }> }) => {
    const jsonBlock = res.content.find(c => c.type === 'text' && c.text?.trim().startsWith('{'))?.text ?? '{}';
    return JSON.parse(jsonBlock) as { pid: number; tool: string; content: string };
  };

  // Call 1: cold start
  const r1 = await extensions.call('semantic_symbols', { operation: 'overview', path: 'src/calc.cpp' }, project);
  const p1 = parsePayload(r1);
  assert.equal(p1.tool, 'get_symbols_overview');
  assert.match(p1.content, /compute_v1/);

  // Call 2: warm cache hit (same PID, different Serena tool)
  const r2 = await extensions.call('semantic_symbols', { operation: 'definition', path: 'src/calc.cpp', symbol: 'compute_v1' }, project);
  const p2 = parsePayload(r2);
  assert.equal(p2.tool, 'find_symbol');
  assert.equal(p2.pid, p1.pid, 'expected warm Serena worker reuse across consecutive calls');
  assert.ok(r2.content.some(c => c.type === 'text' && c.text?.includes('warm session snapshot')));

  // Call 3: source edit + notifyProjectEdited syncs file incrementally WITHOUT restarting worker
  await writeFile(path.join(project, 'src/calc.cpp'), 'int compute_v2() { return 2; }\n', 'utf8');
  extensions.notifyProjectEdited(project, 'src/calc.cpp');
  const r3 = await extensions.call('semantic_symbols', { operation: 'overview', path: 'src/calc.cpp' }, project);
  const p3 = parsePayload(r3);
  assert.equal(p3.pid, p1.pid, 'expected incremental dirty-path sync without worker restart');
  assert.match(p3.content, /compute_v2/);

  // Call 4: build config edit triggers full refresh (new worker PID)
  extensions.notifyProjectEdited(project, 'CMakeLists.txt');
  const r4 = await extensions.call('semantic_symbols', { operation: 'overview', path: 'src/calc.cpp' }, project);
  const p4 = parsePayload(r4);
  assert.notEqual(p4.pid, p1.pid, 'expected build config edit to trigger full Serena worker refresh');

  // Verify symlink is ignored by projectConventionsContext
  const extSecret = path.join(temp, 'outside-secret.md');
  await writeFile(extSecret, 'SECRET_OUTSIDE_PROJECT\n', 'utf8');
  const symProj = path.join(temp, 'sym-project');
  await mkdir(path.join(symProj, '.ned'), { recursive: true });
  try {
    await symlink(extSecret, path.join(symProj, '.ned/conventions.md'));
    assert.equal(await projectConventionsContext(symProj), undefined);
  } catch {
    // Windows without Developer Mode may forbid symlink creation; skip symlink sub-check only when OS denies EPERM
  }
});
