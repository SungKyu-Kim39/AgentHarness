import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Peer } from './rpc';
import { CliRelay } from './cli-relay';
import { formatCliHelp, parseCliArgs, type CliCommand } from './cli-args';
import type { CliAttachParams, CliAttachResult, CliHostStatus } from './cli-policy';

declare const NED_VERSION: string;

function currentVersion(): string {
  return typeof NED_VERSION === 'string' ? NED_VERSION : '0.5.0';
}

function resolveDataRoot(): string {
  if (process.env.NED_DATA_ROOT) return path.resolve(process.env.NED_DATA_ROOT);
  const appData = process.platform === 'win32'
    ? (process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'))
    : (process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'));
  return path.join(appData, 'Ned');
}

function resolveHostExecutable(): string {
  if (process.env.NED_HOST_EXECUTABLE) return path.resolve(process.env.NED_HOST_EXECUTABLE);
  return process.execPath;
}

function resolveOpenCodeBinary(hostExecutable: string): string {
  if (process.env.NED_OPENCODE_CLI) return path.resolve(process.env.NED_OPENCODE_CLI);
  const resources = process.env.NED_RESOURCES_DIR
    ? path.resolve(process.env.NED_RESOURCES_DIR)
    : path.join(path.dirname(hostExecutable), 'resources');
  return path.join(resources, process.platform === 'win32' ? 'opencode-cli.exe' : 'opencode-cli');
}

async function tryConnectHost(descriptorPath: string): Promise<Peer | undefined> {
  const raw = await readFile(descriptorPath, 'utf8').catch(() => undefined);
  if (!raw) return undefined;
  let descriptor: { socket?: string; token?: string };
  try { descriptor = JSON.parse(raw); } catch { return undefined; }
  if (typeof descriptor.socket !== 'string' || typeof descriptor.token !== 'string') return undefined;

  const socket = createConnection(descriptor.socket);
  const connected = await new Promise<boolean>(resolve => {
    const timer = setTimeout(() => { socket.destroy(); resolve(false); }, 3000);
    socket.once('connect', () => { clearTimeout(timer); resolve(true); });
    socket.once('error', () => { clearTimeout(timer); resolve(false); });
  });
  if (!connected) return undefined;

  const peer = new Peer(socket, async () => ({}));
  try {
    await peer.call('hello', { token: descriptor.token }, AbortSignal.timeout(5000));
    return peer;
  } catch {
    peer.close();
    return undefined;
  }
}

async function readFreshStartupError(errorPath: string, sinceMs: number): Promise<string | undefined> {
  const info = await stat(errorPath).catch(() => undefined);
  if (!info || info.mtimeMs < sinceMs - 2000) return undefined;
  const raw = await readFile(errorPath, 'utf8').catch(() => undefined);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { message?: string };
    return typeof parsed.message === 'string' && parsed.message.trim() ? parsed.message.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function ensureHostPeer(dataRoot: string, hostExecutable: string, noTray: boolean): Promise<Peer> {
  const descriptorPath = path.join(dataRoot, 'runtime', 'ned-agent.json');
  const existing = await tryConnectHost(descriptorPath);
  if (existing) return existing;

  const errorPath = path.join(dataRoot, 'runtime', 'headless-startup-error.json');
  const startedAt = Date.now();
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const args = ['--headless', ...(noTray ? ['--no-tray'] : [])];
  const host = spawn(hostExecutable, args, {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: childEnv,
  });
  let spawnFailure: string | undefined;
  host.once('error', error => { spawnFailure = error.message; });
  host.unref();

  const deadline = Date.now() + 90_000;
  let notified = false;
  while (Date.now() < deadline) {
    if (spawnFailure) throw new Error('Ned 백그라운드 호스트를 시작하지 못했습니다: ' + spawnFailure);
    const startupError = await readFreshStartupError(errorPath, startedAt);
    if (startupError) throw new Error(startupError);
    const peer = await tryConnectHost(descriptorPath);
    if (peer) return peer;
    if (!notified && Date.now() - startedAt > 2000) {
      notified = true;
      process.stderr.write('Ned 백그라운드 호스트를 시작하는 중입니다...\n');
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Ned 백그라운드 호스트 시작 대기 시간이 초과되었습니다(90초). Ned 앱 상태를 확인하세요.');
}

export function buildOpenCodeCliArgs(cmd: Extract<CliCommand, { kind: 'tui' | 'run' }>, relayUrl: string): string[] {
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

export function buildOpenCodeCliEnv(dataRoot: string, password: string, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const tuiRoot = path.join(dataRoot, 'runtime', 'cli-tui');
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  return {
    ...env,
    XDG_CONFIG_HOME: path.join(tuiRoot, 'config'),
    XDG_DATA_HOME: path.join(tuiRoot, 'data'),
    XDG_CACHE_HOME: path.join(tuiRoot, 'cache'),
    XDG_STATE_HOME: path.join(tuiRoot, 'state'),
    OPENCODE_CONFIG_DIR: path.join(tuiRoot, 'config', 'opencode'),
    OPENCODE_PASSWORD: password,
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_CLIENT: 'ned-cli',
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

export async function runCli(argv: readonly string[]): Promise<number> {
  let cmd: CliCommand;
  try {
    cmd = parseCliArgs(argv, process.cwd());
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : '인자 오류') + '\n');
    return 2;
  }

  if (cmd.kind === 'help') {
    process.stdout.write(formatCliHelp(currentVersion()) + '\n');
    return 0;
  }
  if (cmd.kind === 'version') {
    process.stdout.write(`Ned ${currentVersion()}\n`);
    return 0;
  }

  const dataRoot = resolveDataRoot();
  const descriptorPath = path.join(dataRoot, 'runtime', 'ned-agent.json');

  if (cmd.kind === 'host') {
    const peer = await tryConnectHost(descriptorPath);
    if (!peer) {
      if (cmd.action === 'stop') {
        process.stdout.write('Ned 호스트가 이미 종료되어 있습니다.\n');
        return 0;
      }
      process.stdout.write('Ned 호스트가 실행 중이 아닙니다.\n');
      return 1;
    }
    try {
      if (cmd.action === 'status') {
        const st = await peer.call('cli/status', {}, AbortSignal.timeout(5000)) as CliHostStatus;
        process.stdout.write([
          `Ned 호스트 상태: 실행 중 (${st.mode === 'gui' ? 'GUI' : 'Headless'})`,
          `버전: ${st.version}`,
          `Zed 편집기: ${st.editorRunning ? '실행 중' : '미실행'}`,
          `연결된 CLI 터미널: ${st.cliPeers}개 (활성 CLI 세션 ${st.cliSessions}개)`,
          `전역 권한 모드: ${st.permissionMode}`,
          `OpenViking 지식: ${st.knowledgeStatus} (자동 기억 ${st.memoryEnabled ? '켜짐' : '꺼짐'})`,
        ].join('\n') + '\n');
        return 0;
      }
      const stopResult = await peer.call('cli/stop', { force: cmd.force }, AbortSignal.timeout(10000)) as { stopped: boolean; message?: string };
      if (!stopResult.stopped) {
        process.stderr.write((stopResult.message ?? 'Ned 호스트를 종료할 수 없습니다.') + '\n');
        return 1;
      }
      process.stdout.write('Ned 백그라운드 호스트 종료를 요청했습니다.\n');
      return 0;
    } finally {
      peer.close();
    }
  }

  const hostExecutable = resolveHostExecutable();
  const opencodeBinary = resolveOpenCodeBinary(hostExecutable);
  const tuiRoot = path.join(dataRoot, 'runtime', 'cli-tui');
  await mkdir(path.join(tuiRoot, 'config', 'opencode'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(tuiRoot, 'data'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(tuiRoot, 'cache'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(tuiRoot, 'state'), { recursive: true, mode: 0o700 });

  const peer = await ensureHostPeer(dataRoot, hostExecutable, cmd.noTray);
  let relay: CliRelay | undefined;
  let attached: CliAttachResult | undefined;
  try {
    const attachParams: CliAttachParams = {
      cwd: cmd.cwd,
      pid: process.pid,
      clientKind: cmd.kind,
      ...(cmd.permissionOverride ? { permissionOverride: cmd.permissionOverride } : {}),
      readOnly: cmd.readOnly,
      disableSubagents: cmd.disableSubagents,
      disableMemory: cmd.disableMemory,
      nonInteractive: cmd.nonInteractive,
    };
    attached = await peer.call('cli/attach', attachParams, AbortSignal.timeout(15000)) as CliAttachResult;
    relay = new CliRelay({
      targetUrl: attached.sidecarUrl,
      clientToken: attached.clientToken,
      password: attached.sidecarPassword,
    });
    const relayUrl = await relay.start();
    const childArgs = buildOpenCodeCliArgs(cmd, relayUrl);
    const childEnv = buildOpenCodeCliEnv(dataRoot, attached.sidecarPassword);

    const ignoreSigint = () => {};
    process.on('SIGINT', ignoreSigint);
    const child = spawn(opencodeBinary, childArgs, {
      cwd: attached.cwd,
      env: childEnv,
      stdio: 'inherit',
      windowsHide: false,
    });
    const forwardTerminate = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    };
    process.once('SIGTERM', forwardTerminate);
    process.once('SIGHUP', forwardTerminate);

    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', error => reject(error));
      child.once('exit', (code, signal) => {
        if (typeof code === 'number') resolve(code);
        else if (signal === 'SIGINT') resolve(130);
        else if (signal === 'SIGTERM') resolve(143);
        else resolve(1);
      });
    }).finally(() => {
      process.off('SIGINT', ignoreSigint);
      process.off('SIGTERM', forwardTerminate);
      process.off('SIGHUP', forwardTerminate);
    });
    return exitCode;
  } finally {
    await relay?.close().catch(() => {});
    if (attached) {
      await peer.call('cli/detach', {}, AbortSignal.timeout(3000)).catch(() => {});
    }
    peer.close();
  }
}

const isMainEntry = typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;
if (isMainEntry && typeof process !== 'undefined' && Array.isArray(process.argv) && process.env.NED_CLI_NO_AUTORUN !== '1') {
  void runCli(process.argv.slice(2))
    .then(code => { process.exitCode = code; })
    .catch(error => {
      process.stderr.write('Ned CLI 오류: ' + (error instanceof Error ? error.message : String(error)) + '\n');
      process.exitCode = 1;
    });
}
