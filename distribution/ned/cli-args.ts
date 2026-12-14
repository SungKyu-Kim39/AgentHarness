import path from 'node:path';
import type { PermissionMode } from './permission-policy';

export type CliCommand =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'host'; action: 'status' | 'stop'; force: boolean }
  | { kind: 'models'; provider?: string; verbose: boolean; noTray: boolean }
  | {
      kind: 'acp';
      cwd: string;
      permissionOverride?: PermissionMode;
      readOnly: boolean;
      disableSubagents: boolean;
      disableMemory: boolean;
      nonInteractive: boolean;
      noTray: boolean;
    }
  | {
      kind: 'tui' | 'mini' | 'run';
      cwd: string;
      permissionOverride?: PermissionMode;
      readOnly: boolean;
      disableSubagents: boolean;
      disableMemory: boolean;
      nonInteractive: boolean;
      noTray: boolean;
      continueSession: boolean;
      sessionId?: string;
      fork: boolean;
      prompt?: string;
      model?: string;
      agent?: string;
      format?: 'default' | 'json';
      files: string[];
      thinking: boolean;
      archived: boolean;
      title?: string;
      message: string[];
    };

export function formatCliHelp(version: string): string {
  return [
    `Ned ${version} · 오프라인 순수 로컬 AI 하네스 (CLI · ACP)`,
    '',
    '사용법:',
    '  ned [옵션] [디렉터리]              지정 폴더(기본값: 현재 폴더)에서 대화형 TUI 시작',
    '  ned mini [옵션]                    경량 대화형 인터페이스 시작 (--model/--agent 지원)',
    '  ned run [옵션] "<프롬프트>"        비대화형 단발 실행 후 결과 출력',
    '  ned models [provider] [--verbose]  설정된 사내 LLM 모델 목록 출력 (Orca/OpenCode 호환)',
    '  ned acp [옵션]                     ACP(Agent Client Protocol) 서버 시작 (외부 Zed · Orca 연동)',
    '  ned host status                    실행 중인 Ned 호스트 상태 확인',
    '  ned host stop [--force]            실행 중인 Ned 호스트 정상 종료',
    '',
    'Ned 제어 옵션:',
    '  -C, --cwd <dir>                    작업 디렉터리(프로젝트/worktree) 명시 지정',
    '  --permission <ask|edits|full>      이 CLI/ACP 세션에만 적용할 권한 모드 오버라이드',
    '  --read-only                        파일 수정·셸·빌드·Git 쓰기 등 쓰기 도구 전면 차단',
    '  --no-subagents                     이 세션의 내부 하위 Agent(Subagent) 비활성화',
    '  --no-memory                        이 세션의 OpenViking 자동 기억 회상·추출 제외',
    '  --non-interactive                  승인·질문 UI 대기 없이 즉시 자동 거절/취소 (무인 자동화용)',
    '  --no-tray                          백그라운드 호스트 자동 기동 시 시스템 트레이 아이콘 숨김',
    '',
    'OpenCode 호환 옵션:',
    '  -c, --continue                     현재 프로젝트의 직전 세션 이어쓰기',
    '  -s, --session <id>                 지정 세션 ID 이어쓰기(또는 지정 ID로 생성)',
    '  --fork                             이어쓰기 시 세션 분기 (ned run / ned mini)',
    '  --prompt "<text>"                  TUI 시작 시 초기 프롬프트 입력',
    '  -m, --model <provider/model>       세션 시작 모델 지정 (ned / ned mini / ned run)',
    '  --agent <build|plan|rea>           에이전트 모드 지정 (ned / ned mini / ned run)',
    '  --format <default|json>            출력 형식 (ned run)',
    '  -f, --file <path>                  첨부 파일 지정 (ned run, 반복 가능)',
    '  --thinking                         사고 과정 표시 (ned run)',
    '  --title "<text>"                   세션 제목 지정 (ned run)',
    '  --archived                         세션 목록에서 숨김 처리 (ned run)',
    '  -v, --version                      Ned 버전 출력',
    '  -h, --help                         이 도움말 출력',
    '',
    '외부 편집기·오케스트레이터 연동 예시:',
    '  순정 Zed:   settings.json -> "agent_servers": { "Ned": { "command": "ned", "args": ["acp"] } }',
    '  Orca 워커:  ned --permission full --no-subagents --no-memory',
    '  코드 리뷰:  ned --read-only --no-subagents --no-memory',
  ].join('\n');
}

function nextValue(argv: readonly string[], index: number, flag: string): { value: string; nextIndex: number } {
  const value = argv[index + 1];
  if (value === undefined || (value.startsWith('-') && value !== '-')) {
    throw new Error(`옵션 ${flag}에 값이 필요합니다.`);
  }
  return { value, nextIndex: index + 1 };
}

const SAFE_MODEL_SELECTOR = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:@+-]+$/;

export function extractOrcaConfigModel(rawJson?: string): string | undefined {
  if (!rawJson || rawJson.length > 1_048_576) return undefined;
  try {
    const parsed = JSON.parse(rawJson) as { model?: unknown };
    if (typeof parsed?.model === 'string' && SAFE_MODEL_SELECTOR.test(parsed.model.trim())) {
      return parsed.model.trim();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseCliArgs(argv: readonly string[], baseCwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): CliCommand {
  const envModel = extractOrcaConfigModel(env.OPENCODE_CONFIG_CONTENT);
  if (argv.length === 0) {
    return {
      kind: 'tui',
      cwd: path.resolve(baseCwd),
      readOnly: false,
      disableSubagents: false,
      disableMemory: false,
      nonInteractive: false,
      noTray: false,
      continueSession: false,
      fork: false,
      ...(envModel ? { model: envModel } : {}),
      files: [],
      thinking: false,
      archived: false,
      message: [],
    };
  }

  if (argv[0] === 'host') {
    const sub = argv[1];
    if (sub === 'status') return { kind: 'host', action: 'status', force: false };
    if (sub === 'stop') {
      const rest = argv.slice(2);
      let force = false;
      for (const token of rest) {
        if (token === '--force' || token === '-f') force = true;
        else if (token === '-h' || token === '--help') return { kind: 'help' };
        else throw new Error(`알 수 없는 host stop 옵션입니다: ${token}`);
      }
      return { kind: 'host', action: 'stop', force };
    }
    if (sub === '-h' || sub === '--help' || sub === undefined) return { kind: 'help' };
    throw new Error(`지원하지 않는 host 명령입니다: ${sub} (status 또는 stop을 사용하세요)`);
  }

  if (argv[0] === 'models') {
    let provider: string | undefined;
    let verbose = false;
    let noTray = false;
    for (let i = 1; i < argv.length; i++) {
      const raw = argv[i];
      if (raw === '-h' || raw === '--help') return { kind: 'help' };
      if (raw === '-v' || raw === '--version') return { kind: 'version' };
      if (raw === '--verbose') { verbose = true; continue; }
      if (raw === '--refresh' || raw === '--print-logs') { continue; }
      if (raw === '--no-tray') { noTray = true; continue; }
      if (raw === '-C' || raw === '--cwd' || raw === '--log-level') {
        const res = nextValue(argv, i, raw);
        i = res.nextIndex;
        continue;
      }
      if (raw.startsWith('--cwd=') || raw.startsWith('--log-level=')) { continue; }
      if (raw.startsWith('-')) {
        throw new Error(`알 수 없는 models 옵션입니다: ${raw}`);
      }
      if (!provider) provider = raw;
      else throw new Error('models 명령은 provider 인자를 최대 1개만 받을 수 있습니다.');
    }
    return { kind: 'models', provider, verbose, noTray };
  }

  let kind: 'tui' | 'mini' | 'run' | 'acp' | 'models' = 'tui';
  let startIndex = 0;

  if (argv[0] === 'run') {
    kind = 'run';
    startIndex = 1;
  } else if (argv[0] === 'mini') {
    kind = 'mini';
    startIndex = 1;
  } else if (argv[0] === 'acp') {
    kind = 'acp';
    startIndex = 1;
  }

  let explicitCwd: string | undefined;
  let permissionOverride: PermissionMode | undefined;
  let readOnly = false;
  let disableSubagents = false;
  let disableMemory = false;
  let nonInteractive = false;
  let noTray = false;
  let verbose = false;
  let continueSession = false;
  let sessionId: string | undefined;
  let fork = false;
  let prompt: string | undefined;
  let model: string | undefined;
  let agent: string | undefined;
  let format: 'default' | 'json' | undefined;
  const files: string[] = [];
  let thinking = false;
  let archived = false;
  let title: string | undefined;
  const positional: string[] = [];
  let passthroughPositionals = false;

  for (let i = startIndex; i < argv.length; i++) {
    const raw = argv[i];
    if (passthroughPositionals) {
      positional.push(raw);
      continue;
    }
    if (raw === '--') {
      passthroughPositionals = true;
      continue;
    }
    if (raw === '-h' || raw === '--help') return { kind: 'help' };
    if (raw === '-v' || raw === '--version') return { kind: 'version' };

    const eqIndex = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eqIndex >= 0 ? raw.slice(0, eqIndex) : raw;
    const inlineValue = eqIndex >= 0 ? raw.slice(eqIndex + 1) : undefined;
    const readVal = () => {
      if (inlineValue !== undefined) return inlineValue;
      const res = nextValue(argv, i, flag);
      i = res.nextIndex;
      return res.value;
    };

    if (flag === '-C' || flag === '--cwd') {
      explicitCwd = readVal();
      continue;
    }
    if (flag === '--permission') {
      const value = readVal();
      if (value !== 'ask' && value !== 'edits' && value !== 'full') {
        throw new Error(`지원하지 않는 권한 모드입니다: ${value} (ask, edits, full 중 선택하세요)`);
      }
      permissionOverride = value;
      continue;
    }
    if (flag === '--read-only') { readOnly = true; continue; }
    if (flag === '--no-subagents') { disableSubagents = true; continue; }
    if (flag === '--no-memory') { disableMemory = true; continue; }
    if (flag === '--non-interactive') { nonInteractive = true; continue; }
    if (flag === '--no-tray') { noTray = true; continue; }
    if (flag === '--print-logs') { continue; }
    if (flag === '--log-level') { readVal(); continue; }
    // Orca OpenCode 2.x workspace launches pass --standalone alongside OPENCODE_CONFIG_CONTENT;
    // Ned keeps routing strictly through its authenticated CliRelay and never forwards --standalone.
    if (flag === '--standalone') { continue; }
    if (kind === 'models' && flag === '--verbose') { verbose = true; continue; }
    if (kind === 'models' && flag === '--refresh') { continue; }
    if (flag === '-c' || flag === '--continue') { continueSession = true; continue; }
    if (flag === '-s' || flag === '--session') { sessionId = readVal(); continue; }
    if (flag === '--fork') { fork = true; continue; }
    if (flag === '--prompt') { prompt = readVal(); continue; }
    if (flag === '-m' || flag === '--model') { model = readVal(); continue; }
    if (flag === '--agent') { agent = readVal(); continue; }
    if (flag === '--format') {
      const value = readVal();
      if (value !== 'default' && value !== 'json') {
        throw new Error(`지원하지 않는 출력 형식입니다: ${value} (default 또는 json)`);
      }
      format = value;
      continue;
    }
    if (flag === '-f' || flag === '--file') { files.push(readVal()); continue; }
    if (flag === '--thinking') { thinking = true; continue; }
    if (flag === '--archived') { archived = true; continue; }
    if (flag === '--title') { title = readVal(); continue; }
    if (flag === '-w' || flag === '--worktree') {
      throw new Error('Ned CLI에서는 --worktree 옵션을 지원하지 않습니다. Orca의 worktree 터미널이나 Ned 내부 worktree_sandbox 도구를 사용하세요.');
    }
    if (flag === '--server' || flag === '--auto' || flag === '--yolo' || flag === '--dangerously-skip-permissions') {
      throw new Error(`옵션 ${flag}는 Ned 보안 정책상 직접 사용할 수 없습니다. 권한 제어는 --permission <ask|edits|full>을 사용하세요.`);
    }
    if (raw.startsWith('-')) {
      throw new Error(`알 수 없는 옵션입니다: ${raw} ("ned --help"로 사용법을 확인하세요)`);
    }
    if (kind === 'tui' && positional.length === 0 && (raw === 'models' || raw === 'acp')) {
      kind = raw;
      continue;
    }
    positional.push(raw);
  }

  if (kind === 'models') {
    if (positional.length > 1) throw new Error('models 명령은 provider 인자를 최대 1개만 받을 수 있습니다.');
    return { kind: 'models', provider: positional[0], verbose, noTray };
  }

  let cwd = path.resolve(baseCwd);
  let message: string[] = [];
  if (kind === 'acp') {
    if (explicitCwd) cwd = path.resolve(baseCwd, explicitCwd);
    else if (positional.length === 1) cwd = path.resolve(baseCwd, positional[0]);
    else if (positional.length > 1) throw new Error('acp 명령은 디렉터리 인자를 최대 1개만 받을 수 있습니다.');
    return {
      kind: 'acp',
      cwd,
      permissionOverride,
      readOnly,
      disableSubagents,
      disableMemory,
      nonInteractive,
      noTray,
    };
  }
  if (kind === 'tui' || kind === 'mini') {
    if (positional.length > 1) {
      throw new Error('대화형 모드는 디렉터리 인자를 1개까지만 받을 수 있습니다. 일회성 프롬프트는 "ned run <프롬프트>"를 사용하세요.');
    }
    if (explicitCwd) {
      cwd = path.resolve(baseCwd, explicitCwd);
      if (positional.length === 1) {
        throw new Error('--cwd와 위치 디렉터리 인자를 동시에 지정할 수 없습니다.');
      }
    } else if (positional.length === 1) {
      cwd = path.resolve(baseCwd, positional[0]);
    }
  } else {
    if (explicitCwd) cwd = path.resolve(baseCwd, explicitCwd);
    message = positional;
  }

  return {
    kind,
    cwd,
    permissionOverride,
    readOnly,
    disableSubagents,
    disableMemory,
    nonInteractive,
    noTray,
    continueSession,
    sessionId,
    fork,
    prompt,
    model: model ?? envModel,
    agent,
    format,
    files,
    thinking,
    archived,
    title,
    message,
  };
}

export function buildOpenCodeCliArgs(cmd: Extract<CliCommand, { kind: 'tui' | 'mini' | 'run' }>, relayUrl: string): string[] {
  if (cmd.kind === 'mini' || (cmd.kind === 'tui' && (cmd.model || cmd.agent))) {
    return [
      'mini',
      '--server', relayUrl,
      ...(cmd.continueSession ? ['--continue'] : []),
      ...(cmd.sessionId ? ['--session', cmd.sessionId] : []),
      ...(cmd.fork ? ['--fork'] : []),
      ...(cmd.model ? ['--model', cmd.model] : []),
      ...(cmd.agent ? ['--agent', cmd.agent] : []),
      ...(cmd.prompt !== undefined ? ['--prompt', cmd.prompt] : []),
    ];
  }
  if (cmd.kind === 'tui') {
    return [
      '--server', relayUrl,
      ...(cmd.continueSession ? ['--continue'] : []),
      ...(cmd.sessionId ? ['--session', cmd.sessionId] : []),
      ...(cmd.prompt !== undefined ? ['--prompt', cmd.prompt] : []),
    ];
  }
  return [
    'run',
    '--server', relayUrl,
    ...(cmd.continueSession ? ['--continue'] : []),
    ...(cmd.sessionId ? ['--session', cmd.sessionId] : []),
    ...(cmd.fork ? ['--fork'] : []),
    ...(cmd.model ? ['--model', cmd.model] : []),
    ...(cmd.agent ? ['--agent', cmd.agent] : []),
    ...(cmd.format ? ['--format', cmd.format] : []),
    ...cmd.files.flatMap(file => ['--file', file]),
    ...(cmd.thinking ? ['--thinking'] : []),
    ...(cmd.archived ? ['--archived'] : []),
    ...(cmd.title !== undefined ? ['--title', cmd.title] : []),
    ...cmd.message,
  ];
}

export function buildOpenCodeCliEnvOverrides(
  dataRoot: string,
  password: string,
  nedVersion = 'Ned 0.5.0',
): Record<string, string> {
  const tuiRoot = path.join(dataRoot, 'runtime', 'cli-tui');
  return {
    XDG_CONFIG_HOME: path.join(tuiRoot, 'config'),
    XDG_DATA_HOME: path.join(tuiRoot, 'data'),
    XDG_CACHE_HOME: path.join(tuiRoot, 'cache'),
    XDG_STATE_HOME: path.join(tuiRoot, 'state'),
    OPENCODE_CONFIG_DIR: path.join(tuiRoot, 'config', 'opencode'),
    OPENCODE_PASSWORD: password,
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_CLIENT: 'ned-cli',
    NED_CLI_VERSION: nedVersion,
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_CONFIG_PROJECT_DISABLE: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
    OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
    DO_NOT_TRACK: '1',
    OTEL_SDK_DISABLED: 'true',
    HF_HUB_OFFLINE: '1',
  };
}

export function buildOpenCodeCliEnv(
  dataRoot: string,
  password: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  nedVersion = 'Ned 0.5.0',
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.OPENCODE_CONFIG_CONTENT;
  return {
    ...env,
    ...buildOpenCodeCliEnvOverrides(dataRoot, password, nedVersion),
  };
}

/**
 * Ned-scoped Electron host flags for starting without opening Zed.
 * Never pass Chromium's built-in `--headless` flag to Electron: Chromium
 * interprets `--headless` before JS executes and renders Windows Tray context
 * menus (and Views widgets) invisibly (electron/electron#48982).
 */
export const NED_BACKGROUND_FLAG = '--ned-background';
export const NED_NO_TRAY_FLAG = '--ned-no-tray';

export function buildBackgroundHostArgs(noTray = false): string[] {
  return [NED_BACKGROUND_FLAG, ...(noTray ? [NED_NO_TRAY_FLAG] : [])];
}
