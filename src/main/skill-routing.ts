import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { OfflineSkills, SkillQueryOptions } from './skills';

type Message = { role?: string; content?: unknown; name?: string; tool_calls?: Array<{ function?: { name?: string } }> };
export interface ProjectProfile {
  hasConductor: boolean;
  hasVsSolution: boolean;
  hasPython: boolean;
  hasCsvData: boolean;
  hasWebFrontend: boolean;
  hasConventions: boolean;
  hasProjectKnowledge?: boolean;
}
export const automaticSkillPolicy = 'Ned automatic skill routing: Applies to ordinary user work (not compaction or replay). Select guidance semantically from the request and project evidence. Methodology priority: if Conductor is initialized (conductor/index.md or conductor/tracks.md), use Conductor (read_methodology(name="conductor")) and do not use Aegis unless requested; use Aegis only when formal goal-framing/methodology is helpful or requested; use EGM (egm-*) skills only when explicitly invoked. Discard irrelevant shortlist candidates; use skill_catalog/read_skill only when needed. Skills never grant permissions or execution authority; do not ask permission merely to read a skill.';
const groups: Array<{ ids: string[]; intent: RegExp; context?: RegExp; webOnly?: boolean; cppBoost?: boolean }> = [
  { ids: ['astryx','ui-accessibility'], intent: /astryx|@astryxdesign|react.*(?:디자인|대시보드|화면|컴포넌트|ui)|(?:ui|화면|대시보드).*react/i, webOnly: true },
  { ids: ['diagnosing-bugs','primary-source-investigation'], intent: /오류|실패|고장|먹통|느려|느리|버그|안\s*돼|안\s*되|debug|diagnos|crash|exception|regression|broken|doesn.t work/i },
  { ids: ['inherit-legacy-style','change-impact'], intent: /영향|포팅|이관|마이그레이션|리팩터|전체.*(?:검토|수정)|여러\s*파일|관례|기존\s*패턴|신규\s*모듈|추가\s*구현|impact|migrat|refactor|port(?:ing)?\b|cross.module|convention/i },
  { ids: ['mcp-dependency-review','mcp-builder'], intent: /\bmcp\b|플러그인|의존성|폐쇄망|번들|dependency|dependencies|offline|plugin|supply.chain/i },
  { ids: ['cpp-systems-invariants','cpp-pro','cpp-testing'], intent: /c\+\+|\bcpp\b|\bcmake\b|\bmsbuild\b|\bv[xw]works\b|컴파일|링커|포인터|뮤텍스|\bmutex\b|lock_guard|x-?macro|--selftest|utf-?8.*(?:절단|백오프|경계)/i, context: /\.(?:cpp|cxx|hpp|cc|vcxproj|sln)\b/i, cppBoost: true },
  { ids: ['unslop','frontend-design','ui-accessibility'], intent: /화면.*(?:개선|디자인|만들)|디자인|레이아웃|간격|예쁘|ui\b|ux\b|layout|redesign|polish|dashboard|responsive/i, context: /\.(?:tsx|jsx|css|html|vue|svelte)\b/i, webOnly: true },
  { ids: ['ui-accessibility','react-best-practices'], intent: /접근성|키보드|포커스|반응형|웹\s*표준|브라우저\s*호환|accessib|keyboard|focus|popover|dialog|web performance|container quer/i, webOnly: true },
  { ids: ['humanize-korean','developer-documents'], intent: /윤문|번역투|문체|자연스럽.*(?:글|문장)|글.*자연스럽|한국어.*(?:다듬|수정)|한글.*(?:다듬|수정)/i },
  { ids: ['code-review','primary-source-investigation'], intent: /코드\s*리뷰|코드.*검토|검토.*코드|리뷰|code review|review.*(?:diff|branch|commit|code)/i },
  { ids: ['spec-grounded-verification','verification-before-completion'], intent: /검증|테스트|재현|회귀|게이트|단언|완료.*확인|test|verify|gate|regression|quality assurance/i },
  { ids: ['primary-source-investigation','spec-grounded-verification'], intent: /의미론|원전|스펙.*(?:해석|기준|확인)|초기값|절단\s*규칙|거부\s*규칙|경계\s*조건|\bicd\b|semant|spec.*rule|primary\s*source/i },
  { ids: ['webapp-testing'], intent: /브라우저.*(?:테스트|검증)|웹\s*(?:앱|페이지).*(?:테스트|검증)|playwright|e2e.*(?:테스트|검증)/i, webOnly: true },
  { ids: ['codebase-design','inherit-legacy-style'], intent: /모듈|설계|도메인|아키텍처|인터페이스|architecture|module|domain model|interface design/i },
  { ids: ['session-handoff'], intent: /회고|인계|이어.*(?:pc|세션)|handoff|postmortem/i },
  { ids: ['explore-data','statistical-analysis','validate-data'], intent: /데이터.*분석|통계|가설.*검정|실험.*분석|data analysis|statistic|experiment/i },
  { ids: ['python-intranet-venv'], intent: /\bpip\b|\bvenv\b|\.venv|가상환경|패키지.*(?:설치|문서|api)|requirements\.txt|pypi|라이브러리.*(?:설치|시그니처|문서)/i },
  { ids: ['data-app-builder','webapp-testing'], intent: /\bmarimo\b|\bstreamlit\b|\buvicorn\b|데이터.*(?:앱|대시보드|웹앱)|리액티브\s*노트북|interactive.*(?:dashboard|app)/i },
  { ids: ['spec-driven-dev','writing-plans'], intent: /명세\s*주도|스펙.*(?:작성|기반|먼저|관리)|spec[-\s]?driven|\bsdd\b|specs\/|요구사항.*(?:명세서|체크리스트)/i },
  { ids: ['architecture-diagramming'], intent: /\bdrawio\b|\.drawio|\bmermaid\b|다이어그램|구성도|아키텍처.*(?:그림|도식|시각화)|시퀀스.*도|flowchart/i },
];
const explicitEgmPattern = /(?:\/skill-egm-|\$egm-|\begm-[a-z0-9-]+\b|\begm\b|금붕어\s*(?:모드|검토|리뷰)|goldfish)/i;
const explicitMethodologyPattern = /(?:\baegis\b|\bconductor\b|\/aegis-goal|goal\s*framing|방법론|methodology|conductor\/)/i;

export function isExplicitEgmRequest(input: string): boolean {
  return explicitEgmPattern.test(input);
}

export function methodologyRequested(input: unknown): boolean {
  if (!Array.isArray(input)) return false;
  const recentUsers = (input as Message[])
    .filter(message => message?.role === 'user')
    .map(message => text(message.content))
    .filter(raw => raw.trim() && !isCompactionPrompt(raw))
    .slice(-2);
  return recentUsers.some(raw => explicitMethodologyPattern.test(requestText(raw)));
}

export async function hasConductorProject(project?: string): Promise<boolean> {
  if (!project) return false;
  for (const rel of ['conductor/index.md', 'conductor/tracks.md']) {
    try {
      const st = await lstat(path.join(project, rel));
      if (st.isFile() && !st.isSymbolicLink()) return true;
    } catch { /* missing */ }
  }
  return false;
}

const PROFILE_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', 'vendor', '.cache', '__pycache__', '.vs', 'x64', 'Debug', 'Release']);

/** Lightweight 2-level project stack scan used to disclose matching tools without requiring prompt keywords. */
export async function inspectProjectProfile(project?: string): Promise<ProjectProfile> {
  const empty: ProjectProfile = {
    hasConductor: false,
    hasVsSolution: false,
    hasPython: false,
    hasCsvData: false,
    hasWebFrontend: false,
    hasConventions: false,
  };
  if (!project) return empty;
  const profile: ProjectProfile = { ...empty, hasConductor: await hasConductorProject(project) };
  for (const rel of ['.ned/conventions.md', 'docs/conventions.md', 'AGENTS.md']) {
    try {
      const st = await lstat(path.join(project, rel));
      if (st.isFile() && !st.isSymbolicLink() && st.size > 0 && st.size <= 65536) {
        profile.hasConventions = true;
        break;
      }
    } catch { /* missing */ }
  }
  let visited = 0;
  const scan = async (dir: string, depth: number) => {
    if (depth > 2 || visited >= 240) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const subdirs: string[] = [];
    for (const entry of entries) {
      if (++visited > 240) break;
      if (entry.isSymbolicLink()) continue;
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (lower === '.venv' || lower === 'venv') { profile.hasPython = true; continue; }
        if (!PROFILE_SKIP_DIRS.has(entry.name) && !PROFILE_SKIP_DIRS.has(lower) && !lower.startsWith('.')) {
          subdirs.push(path.join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (/\.(?:sln|vcxproj|csproj)$/.test(lower) || lower === 'cmakelists.txt') profile.hasVsSolution = true;
      else if (/\.(?:py|pyw)$/.test(lower) || lower === 'pyproject.toml' || lower === 'requirements.txt' || lower === 'setup.py') profile.hasPython = true;
      else if (/\.(?:csv|tsv|parquet|duckdb)$/.test(lower)) profile.hasCsvData = true;
      else if (/\.(?:tsx|jsx|vue|svelte)$/.test(lower) || lower === 'vite.config.ts' || lower === 'vite.config.js' || lower === 'next.config.js' || lower === 'next.config.mjs') profile.hasWebFrontend = true;
    }
    if (depth < 2) {
      for (const sub of subdirs.slice(0, 20)) {
        if (visited >= 240) break;
        await scan(sub, depth + 1);
      }
    }
  };
  await scan(project, 0);
  return profile;
}

export async function methodologyGuidance(project?: string): Promise<string> {
  if (await hasConductorProject(project)) {
    return '[방법론 우선순위 · Conductor] 이 프로젝트에는 Conductor(conductor/index.md 또는 conductor/tracks.md)가 초기화되어 있습니다. 기본 방법론으로 Conductor(read_methodology(name="conductor"))를 사용하고, 사용자가 명시적으로 요청하지 않는 한 Aegis를 사용하지 마세요. EGM(egm-*) 스킬은 사용자가 명시적으로 호출한 경우에만 사용하세요.';
  }
  return '[방법론 우선순위 · Aegis] 이 프로젝트는 Conductor가 초기화되지 않았습니다. 기본 방법론으로 Aegis(read_methodology(name="aegis"))를 사용하세요. EGM(egm-*) 스킬은 사용자가 명시적으로 호출한 경우에만 사용하세요.';
}
function text(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n');
  return '';
}

const reaTrigger = /(?:(?:ned_host_)?rea_(?:ghidra|inspect)\b|\bghidra\b|\brea\b|리버싱|역공학|디컴파일|디스어셈블|decompil|disassembl|binary.*analy|바이너리.*분석)/i;
const reaBinaryPrompt = /(?:\.(?:exe|dll|so|elf|sys|bin|pyc)\b.{0,30}(?:분석|역공학|디컴파일|디스어셈블|리버싱|함수\s*(?:분석|추출|찾)|inspect|analyz|reverse)|(?:분석|역공학|디컴파일|디스어셈블|리버싱).{0,30}\.(?:exe|dll|so|elf|sys|bin|pyc)\b)/i;
const reaOptOut = /(?:\b(?:ned_host_)?rea_(?:ghidra|inspect)\b|\b(?:rea|ghidra)\b|리버싱|역공학|디컴파일).{0,30}(?:쓰지|사용하지|실행하지|하지\s*마|없이|말고|끄|그만|금지|중지\s*해|중단\s*해)|(?:do not|don't|never|without|stop using)\s+(?:use\s+)?(?:(?:ned_host_)?rea_(?:ghidra|inspect)|rea|ghidra)\b/i;
const taskSwitch = /(?:대신|말고|다른\s*(?:작업|주제|프로젝트|파일)|그만|instead|new topic|different task)/i;
const continuation = /^(?:(?:아까|지금|이전|직전|중단된|끊긴|하던|남은|방금|그|네|응|답변|응답|작업|분석|정리|내용|결과)(?:을|를|은|는|이|가)?\s*[,.:]?\s*){0,8}(?:이어서|이어\s*(?:서|줘|주세요|가|해)|계속(?:\s|해|해서|$)|마저)|^(?:(?:please|yes|ok|okay)[, ]+)?(?:continue|resume|go on|carry on)\b/i;
const compactionPrompt = /^(?:You MUST summarize the conversation above into a structured summary|Update the existing checkpoint in the conversation above into one consolidated summary|The previous response did not fill in the required summary template)/;

export function normalizeConversationMode(mode?: string): string {
  const value = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
  return value || 'build';
}

export function isReaMode(mode?: string): boolean {
  return normalizeConversationMode(mode) === 'rea';
}

export function conversationModeLabel(mode?: string): string {
  const normalized = normalizeConversationMode(mode);
  if (normalized === 'rea') return 'REA';
  if (normalized === 'plan') return 'Plan';
  if (normalized === 'build') return 'Build';
  return mode?.trim() || 'Build';
}

export function reaModeRequiredWarning(currentMode?: string): string {
  const label = conversationModeLabel(currentMode);
  return `REA 도구(rea_ghidra, rea_inspect)는 REA 대화 모드에서만 사용할 수 있습니다. 현재 대화 모드(${label})에서는 실행할 수 없으므로 대화 모드를 REA로 변경한 뒤 다시 시도하세요.`;
}

export function isCompactionPrompt(input: string): boolean {
  return compactionPrompt.test(input.trim());
}

function requestText(request: string) {
  return request.split('\n\n다음 스킬 문서를 작업 지침으로 참고하세요.', 1)[0].replace(/```[\s\S]*?```/g, ' ').trim();
}

export function isContinuationTurn(request: string): boolean {
  const candidate = requestText(request).replace(/^사용자가 선택한 Ned 스킬 /, '');
  return candidate.length <= 160 && !taskSwitch.test(candidate) && continuation.test(candidate);
}

export function reaTurnIntent(request: string): 'request' | 'continue' | 'reset' {
  const candidate = requestText(request).replace(/^사용자가 선택한 Ned 스킬 /, '');
  if (reaOptOut.test(candidate)) return 'reset';
  if (reaTrigger.test(candidate)) return 'request';
  return isContinuationTurn(request) ? 'continue' : 'reset';
}

export function reaPromptNeedsModeWarning(request: string): boolean {
  const candidate = requestText(request).replace(/^사용자가 선택한 Ned 스킬 /, '');
  if (!candidate || reaOptOut.test(candidate)) return false;
  return reaTrigger.test(candidate) || reaBinaryPrompt.test(candidate);
}

export function reaModeGuidance(input: unknown, currentMode?: string): string | undefined {
  if (isReaMode(currentMode) || !Array.isArray(input)) return undefined;
  const userTexts = (input as Message[])
    .filter(message => message?.role === 'user')
    .map(message => text(message.content))
    .filter(raw => raw.trim() && !isCompactionPrompt(raw));
  if (!userTexts.length) return undefined;
  const latest = userTexts.at(-1)!;
  if (reaOptOut.test(requestText(latest))) return undefined;
  let candidate = latest;
  if (!reaPromptNeedsModeWarning(latest) && isContinuationTurn(latest)) {
    let anchor = userTexts.length - 1;
    while (anchor > 0 && isContinuationTurn(userTexts[anchor])) anchor--;
    candidate = userTexts[anchor];
  }
  if (!reaPromptNeedsModeWarning(candidate)) return undefined;
  const label = conversationModeLabel(currentMode);
  return `[REA 대화 모드 전환 필요] 현재 대화 모드는 ${label}입니다. REA 도구(rea_ghidra, rea_inspect)는 REA 대화 모드에서만 사용할 수 있습니다. 사용자에게 "현재 대화 모드가 ${label}이므로 REA 도구를 사용할 수 없습니다. 대화 모드를 REA로 변경한 뒤 다시 요청해 주세요."라고 명확히 경고하고 안내하세요. REA 도구를 실행했거나 분석을 완료한 것처럼 답하지 마세요.`;
}

export function formatModeConfigOptions<T extends Record<string, any>>(list: T[]): T[] {
  return list.map(option => {
    if ((option?.id !== 'mode' && option?.category !== 'mode') || !Array.isArray(option.options)) return option;
    return {
      ...option,
      options: option.options.map((entry: any) =>
        typeof entry?.value === 'string' && entry.value.toLowerCase() === 'rea' ? { ...entry, name: 'REA' } : entry
      ),
    };
  });
}

export function extractModeFromConfigOptions(list?: unknown): string | undefined {
  if (!Array.isArray(list)) return undefined;
  const item = list.find((option: any) => option?.id === 'mode' || option?.category === 'mode');
  return typeof item?.currentValue === 'string' && item.currentValue.trim() ? item.currentValue.trim() : undefined;
}

export const specializedTools = [
  { prefix: 'desktop_', trigger: /(?:desktop|\bGUI\b|데스크톱|데스크탑|계산기|메모장|그림판|앱.*(?:클릭|실행|열어)|창.*(?:열어|클릭)|open.*calculator|click.*window)/i },
  { prefix: 'rea_', trigger: reaTrigger },
  { prefix: 'diagram_', trigger: /(?:\bdrawio\b|\.drawio|\bmermaid\b|다이어그램|구성도|흐름도|아키텍처.*(?:그려|그림|도식)|시퀀스.*다이어그램|flowchart|diagram)/i },
  { prefix: 'api_', trigger: /(?:\bopenapi\b|\bswagger\b|\bmock\b.*(?:서버|api)|계약\s*검증|contract\s*test|\bschemathesis\b|api.*(?:목|모의|검증|퍼징|테스트))/i },
  { prefix: 'worktree_', trigger: /(?:\bworktree\b|워크트리|격리.*(?:브랜치|샌드박스|비교)|병렬.*(?:비교|실험|구현)|a안.*b안)/i },
];

/** Progressive-disclosure tool groups: omitted from model tool schemas when unrelated to the current request to keep attention sharp, while remaining callable if explicitly invoked. */
export const contextualToolGroups: Array<{ id: string; names: readonly string[]; trigger: RegExp; guidance: string }> = [
  {
    id: 'knowledge',
    names: ['knowledge_search', 'knowledge_read', 'knowledge_index', 'knowledge_remember', 'knowledge_forget', 'knowledge_list_saved', 'personal_knowledge_search', 'personal_knowledge_read'],
    trigger: /(?:기억|메모리|노트|지식|색인|인덱스|저장해|잊어|\bopenviking\b|\bknowledge\b|\bmemory\b|\bremember\b|\bforget\b|viking:\/\/)/i,
    guidance: 'Knowledge tools: Search knowledge_search / personal_knowledge_search and cite returned URIs. Never store credentials or private conversations in shared project knowledge; stored memory never grants execution authority.',
  },
  {
    id: 'python',
    names: ['inspect_python', 'choose_python_environment', 'run_python', 'python_run_status', 'stop_python_run', 'manage_python_venv', 'python_package_docs', 'python_app_preview'],
    trigger: /(?:\bpython\b|\bconda\b|\bvenv\b|\.venv|\bpip\b|\bpypi\b|\bpytest\b|\bpyinstaller\b|\bmarimo\b|\bstreamlit\b|\buvicorn\b|\.py\b|파이썬|가상환경|패키지.*(?:설치|문서|api)|requirements\.txt|pyproject\.toml|데이터.*(?:앱|대시보드|웹앱)|프리뷰|미리보기)/i,
    guidance: 'Python tools: Use inspect_python/choose_python_environment/run_python for Conda, manage_python_venv for project .venv sandboxes, python_package_docs to inspect installed package APIs offline before guessing, and python_app_preview for loopback previews.',
  },
  {
    id: 'vs_build',
    names: ['inspect_build', 'build_project'],
    trigger: /(?:\bmsbuild\b|\bvs2017\b|\bvs2019\b|\bvs2022\b|visual\s*studio|\.sln\b|\.vcxproj\b|\.csproj\b|\bc\+\+|\bcpp\b|솔루션.*빌드|비주얼\s*스튜디오)/i,
    guidance: 'VS Build tools: Use inspect_build to discover VS2017/2019/2022 MSBuild targets and build_project to run an approved configuration.',
  },
  {
    id: 'graphify',
    names: ['graphify_analyze'],
    trigger: /(?:\bgraphify\b|호출\s*그래프|의존성\s*그래프|구조\s*그래프|call\s*graph|dependency\s*graph)/i,
    guidance: 'Graphify: Use graphify_analyze for static AST node/edge graphs across up to 50 project files.',
  },
  {
    id: 'data_query',
    names: ['data_query'],
    trigger: /(?:\bduckdb\b|\.duckdb\b|\.csv\b|\.tsv\b|\.parquet\b|\bsql\b|데이터.*(?:분석|쿼리|조회|집계))/i,
    guidance: 'Data query: Use data_query for read-only DuckDB SELECT queries over project CSV/TSV/Parquet/.duckdb inputs.',
  },
  {
    id: 'browser',
    names: ['browser_check'],
    trigger: /(?:\bplaywright\b|\bbrowser\b|브라우저|웹페이지|웹앱|화면.*(?:확인|검증|캡처|스크린샷)|localhost|127\.0\.0\.1|http:\/\/|접근성|프론트엔드.*(?:검증|테스트))/i,
    guidance: 'Browser check: Use browser_check to verify local loopback HTTP previews via isolated Playwright.',
  },
  {
    id: 'spec',
    names: ['spec_workflow'],
    trigger: /(?:\bspec_workflow\b|명세\s*주도|스펙.*(?:작성|기반|먼저|관리|초기화|검증)|spec[-\s]?driven|\bsdd\b|specs\/)/i,
    guidance: 'Spec workflow: Use spec_workflow to initialize, inspect, and verify specs/<feature>/ artifacts.',
  },
  {
    id: 'checkpoint',
    names: ['project_checkpoint'],
    trigger: /(?:\bcheckpoint\b|체크포인트|되돌리|원복|롤백|복구|\brollback\b|\brestore\b|\brecovery\b|일괄\s*변경\s*복구)/i,
    guidance: 'Checkpoints: Use project_checkpoint to list, diff, restore shadow-Git checkpoints, or recover incomplete multi-file batches.',
  },
  {
    id: 'methodology',
    names: ['read_methodology'],
    trigger: explicitMethodologyPattern,
    guidance: 'Methodology: Use read_methodology(name="conductor") when Conductor is initialized, otherwise read_methodology(name="aegis") when requested.',
  },
  {
    id: 'external',
    names: ['read_external_file', 'list_external_directory'],
    trigger: /(?:[a-z]:[\\/]|외부.*(?:파일|폴더|경로|디렉터리|문서)|프로젝트.*(?:밖|외부)|상위\s*폴더|바탕화면|다운로드|내\s*문서|\bexternal\b|read_external|list_external)/i,
    guidance: 'External read: Use read_external_file/list_external_directory for read-only local paths outside the project (protected profile/Ned paths remain blocked; external writes are never allowed).',
  },
];

const contextualToolByName = new Map<string, (typeof contextualToolGroups)[number]>();
for (const group of contextualToolGroups) {
  for (const name of group.names) contextualToolByName.set(name, group);
}

const specializedGuidanceByPrefix: Record<string, string> = {
  desktop_: 'Desktop GUI tools: Use desktop_status, desktop_list_windows, desktop_list_apps, desktop_launch, and desktop_snapshot before semantic actions. Read agent-desktop and agent-desktop-windows guidance. Launch dispatch alone does not verify completion. Windows Calculator standard mode uses sequential arithmetic; switch to scientific mode via observed UI for operator precedence and read the actual result. Never control global input, terminals, editors, or approval windows.',
  diagram_: 'Diagram tools: Use diagram_generate for editable .drawio XML or offline Mermaid SVG/PNG rendering.',
  api_: 'API tools: Use api_mock_server and api_contract_test for loopback/intranet OpenAPI/Swagger mocking and contract verification.',
  worktree_: 'Worktree tools: Use worktree_sandbox or spawn_subagent(isolation="worktree") for isolated parallel Git worktree experiments.',
};

export function contextualToolGuidance(visibleToolNames: readonly string[]): string | undefined {
  const stripped = visibleToolNames.map(name => name.replace(/^ned_host_/, ''));
  const notes: string[] = [];
  const addedGroups = new Set<string>();
  for (const [prefix, note] of Object.entries(specializedGuidanceByPrefix)) {
    if (stripped.some(name => name.startsWith(prefix))) notes.push(note);
  }
  for (const name of stripped) {
    const group = contextualToolByName.get(name);
    if (group && !addedGroups.has(group.id)) {
      addedGroups.add(group.id);
      notes.push(group.guidance);
    }
  }
  return notes.length ? notes.join('\n') : undefined;
}

export function specializedToolRequested(name: string, request: string, reaRequested?: boolean) {
  const group = specializedTools.find(group => name.replace(/^ned_host_/, '').startsWith(group.prefix));
  if (group?.prefix === 'rea_') return reaRequested ?? (reaTurnIntent(request) === 'request');
  return !group || group.trigger.test(request.replace(/```[\s\S]*?```/g, ' '));
}

export interface ToolVisibilityOptions {
  hasConductor?: boolean;
  profile?: Partial<ProjectProfile>;
  suppressAutoConductor?: boolean;
}

export function contextualToolVisible(name: string, request: string, options?: ToolVisibilityOptions): boolean {
  const bare = name.replace(/^ned_host_/, '');
  const group = contextualToolByName.get(bare);
  if (!group) return true;
  const profile = options?.profile;
  if (group.id === 'methodology') {
    const conductorVisible = (options?.hasConductor ?? profile?.hasConductor ?? false) && !options?.suppressAutoConductor;
    if (conductorVisible) return true;
  }
  if (group.id === 'vs_build' && profile?.hasVsSolution) return true;
  if (group.id === 'data_query' && profile?.hasCsvData) return true;
  if (group.id === 'knowledge' && profile?.hasProjectKnowledge) return true;
  return group.trigger.test(request.replace(/```[\s\S]*?```/g, ' '));
}

export function hideUnrequestedTools(
  body: { messages?: Array<Message>; tools?: Array<{ function?: { name?: string } }> },
  reaRequested?: boolean,
  requestContext?: string,
  options?: ToolVisibilityOptions,
) {
  if (!Array.isArray(body.tools) || !Array.isArray(body.messages)) return;
  const userTexts = body.messages
    .filter(message => message.role === 'user')
    .map(message => text(message.content))
    .filter(raw => !isCompactionPrompt(raw));
  let anchor = userTexts.length - 1;
  while (anchor > 0 && isContinuationTurn(userTexts[anchor])) anchor--;
  const start = Math.min(anchor, Math.max(0, userTexts.length - 2));
  const recentUsers = userTexts.slice(start);
  const request = requestContext ?? recentUsers
    .map(raw => raw.split('\n\n다음 스킬 문서를 작업 지침으로 참고하세요.', 1)[0])
    .join('\n');
  const rea = reaRequested ?? recentUsers.reduce((allowed, raw) => {
    const intent = reaTurnIntent(raw);
    return intent === 'request' || (intent === 'continue' && allowed);
  }, false);
  body.tools = body.tools.filter(tool => {
    const name = tool.function?.name ?? '';
    return specializedToolRequested(name, request, rea) && contextualToolVisible(name, request, options);
  });
}

/** Local shortlist only; the answering model still checks semantic relevance and may choose another skill. */
export async function automaticSkillContext(
  skills: OfflineSkills,
  input: unknown,
  maximumBytes = 6500,
  project?: string,
  options?: SkillQueryOptions & { profile?: Partial<ProjectProfile> },
): Promise<string | undefined> {
  if (maximumBytes < Buffer.byteLength(JSON.stringify(automaticSkillPolicy))) return;
  if (!Array.isArray(input)) return;
  const messages = input.slice(-80) as Message[];
  const users = messages.filter(m => m.role === 'user').slice(-4).map(m => text(m.content).slice(-6000));
  if (!users.length || /(?:스킬.*(?:사용하지|쓰지)\s*마|do not use (?:any )?skills|no skills)/i.test(users.at(-1)!)) return;
  if (isCompactionPrompt(users.at(-1)!)) return;
  if (users.at(-1)!.startsWith('사용자가 선택한 Ned 스킬 /skill-')) return;
  const latest = users.at(-1)!.replace(/```[\s\S]*?```/g, ' ');
  const context = users.join('\n');
  let lastUser = messages.length - 1;
  while (lastUser >= 0 && messages[lastUser].role !== 'user') lastUser--;
  const tools = messages.slice(lastUser + 1).filter(m => m.role === 'assistant').slice(-8).flatMap(m => m.tool_calls?.map(t => t.function?.name ?? '') ?? []).join(' ');
  const catalog = await skills.activeCatalog(project, options), available = new Set(catalog.map(s => s.id));
  if (!catalog.length) return;
  const explicitEgm = isExplicitEgmRequest(latest);
  const profile = options?.profile;
  const scores = new Map<string, number>();
  for (const entry of catalog) {
    if (entry.id.startsWith('egm-') && !explicitEgm) continue;
    if (new RegExp('(?:^|[^a-z0-9-])' + entry.id + '(?:$|[^a-z0-9-])', 'i').test(latest)) scores.set(entry.id, 100);
  }
  for (const group of groups) {
    if (group.webOnly && profile && profile.hasWebFrontend === false && (profile.hasVsSolution || profile.hasPython)) {
      if (!group.context?.test(context)) continue;
    }
    let score = group.intent.test(latest) ? 20 : group.intent.test(context) ? 6 : group.context?.test(context) ? 4 : 0;
    if (group.cppBoost && profile?.hasVsSolution && score > 0) score += 4;
    if (score) group.ids.forEach((id, i) => {
      if (id.startsWith('egm-') && !explicitEgm) return;
      if (available.has(id)) scores.set(id, (scores.get(id) ?? 0) + score - i);
    });
  }
  if (/desktop_|계산기|데스크톱.*조작|컴퓨터.*조작|click.*window|open.*calculator/i.test(latest + ' ' + tools)) {
    for (const id of ['agent-desktop','agent-desktop-windows']) if (available.has(id)) scores.set(id, 80);
  }
  if (/\borca\b|오케스트레이션|오케스트레이터|코디네이터|워커\s*(?:생성|실행|조율|위임)|worker-start|worktree\s+handover/i.test(latest)) {
    if (available.has('orchestration')) scores.set('orchestration', Math.max(scores.get('orchestration') ?? 0, 90));
    if (available.has('orca-cli')) scores.set('orca-cli', Math.max(scores.get('orca-cli') ?? 0, 70));
  }
  const selected = [...scores].sort((a,b) => b[1]-a[1]).slice(0,2).map(([id]) => id);
  const language = latest.length < 8 && !selected.length;
  if (language) return;
  const instructions = automaticSkillPolicy;
  if (!selected.length) return;
  const perDocument = Math.floor((maximumBytes - Buffer.byteLength(instructions) - 1024) / selected.length);
  if (perDocument < 1000) return instructions;
  const documents = [];
  for (const id of selected) {
    const customScope = catalog.find(entry => entry.id === id)?.scope;
    const read = await skills.read(id, 'SKILL.md', 0, project, options).catch(error => { if (!customScope) throw error; return undefined; });
    if (!read) continue;
    const content = read.split('--- SKILL.md ---\n')[1] ?? read;
    const bytes = Buffer.from(content); let end = Math.min(bytes.length,perDocument);
    while (end > 0 && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    const scopeLabel = customScope === 'project' ? ' project skill' : customScope === 'orca' ? ' Orca skill' : customScope === 'user' ? ' user skill' : '';
    documents.push(`Automatically loaded${scopeLabel}: ${id}\n${bytes.subarray(0,end).toString('utf8')}${end < bytes.length ? '\n[Excerpt only: read_skill retrieves the reviewed document and references when needed.]' : ''}`);
  }
  const candidates = selected.map(id => id + ' — ' + catalog.find(entry => entry.id === id)!.description.split(/\r?\n/, 1)[0].slice(0, 120)).join('\n');
  const result = 'Relevant Ned skills:\n' + candidates + '\n\n' + documents.join('\n\n');
  return Buffer.byteLength(JSON.stringify(result)) <= maximumBytes ? result : instructions;
}
