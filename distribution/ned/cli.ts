import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Peer } from './rpc';
import { CliRelay } from './cli-relay';
import { buildBackgroundHostArgs, buildOpenCodeCliArgs, buildOpenCodeCliEnv, buildOpenCodeCliEnvOverrides, formatCliHelp, parseCliArgs, type CliCommand } from './cli-args';
import { extractOrcaSessionContext, type CliAttachParams, type CliAttachResult, type CliHostStatus } from './cli-policy';

export { buildBackgroundHostArgs, buildOpenCodeCliArgs, buildOpenCodeCliEnv, buildOpenCodeCliEnvOverrides };

declare const NED_VERSION: string;
declare const NED_ENGINE_VERSION: string;
declare const NED_CLI_ENTRY: boolean | undefined;

const SPEC_PREFIX = 'NED_CLI_SPEC:';

function currentVersion(): string {
  return typeof NED_VERSION === 'string' ? NED_VERSION : '0.6.1';
}

function currentEngineVersion(): string {
  return typeof NED_ENGINE_VERSION === 'string' ? NED_ENGINE_VERSION : '2.4.4';
}

function isOpenCodeVersionCompatProbe(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NED_OPENCODE_VERSION_COMPAT === '1') return true;
  if (env.OPENCODE_CLIENT === 'acp' || env.OPENCODE_ENABLE_QUESTION_TOOL !== undefined) return true;
  const stdoutIsTty = env.NED_STDOUT_IS_TTY === '1' || (env.NED_STDOUT_IS_TTY === undefined && process.stdout.isTTY === true);
  if (!stdoutIsTty && Object.keys(env).some(key => key.startsWith('ORCA_'))) return true;
  return false;
}

function emitPrepareSpec(payload: Record<string, unknown>) {
  process.stdout.write(SPEC_PREFIX + JSON.stringify(payload) + '\n');
}

function waitForLeaseRelease(): Promise<void> {
  return new Promise<void>(resolve => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      process.stdin.off('end', finish);
      process.stdin.off('close', finish);
      process.stdin.off('error', finish);
      process.off('SIGTERM', finish);
      process.off('SIGHUP', finish);
      resolve();
    };
    process.stdin.once('end', finish);
    process.stdin.once('close', finish);
    process.stdin.once('error', finish);
    process.once('SIGTERM', finish);
    process.once('SIGHUP', finish);
    process.stdin.resume();
    if (process.stdin.readableEnded || process.stdin.destroyed) finish();
  });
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

  const args = buildBackgroundHostArgs(noTray);
  const host = spawn(hostExecutable, args, {
    detached: true,
    windowsHide: false,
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

export async function runCli(rawArgv: readonly string[]): Promise<number> {
  const prepareMode = rawArgv[0] === '--internal-prepare';
  const argv = prepareMode ? rawArgv.slice(1) : rawArgv;

  const finishExit = (code: number, out?: string, err?: string): number => {
    if (prepareMode) {
      emitPrepareSpec({
        action: 'exit',
        code,
        ...(out ? { stdout: out } : {}),
        ...(err ? { stderr: err } : {}),
      });
    } else {
      if (out) process.stdout.write(out);
      if (err) process.stderr.write(err);
    }
    return code;
  };

  let cmd: CliCommand;
  try {
    cmd = parseCliArgs(argv, process.cwd());
  } catch (error) {
    return finishExit(2, undefined, (error instanceof Error ? error.message : '인자 오류') + '\n');
  }

  if (cmd.kind === 'help') {
    return finishExit(0, formatCliHelp(currentVersion()) + '\n');
  }
  if (cmd.kind === 'version') {
    const out = isOpenCodeVersionCompatProbe() ? `${currentEngineVersion()}\n` : `Ned ${currentVersion()}\n`;
    return finishExit(0, out);
  }

  const dataRoot = resolveDataRoot();
  const descriptorPath = path.join(dataRoot, 'runtime', 'ned-agent.json');

  if (cmd.kind === 'host') {
    const peer = await tryConnectHost(descriptorPath);
    if (!peer) {
      if (cmd.action === 'stop') {
        return finishExit(0, 'Ned 호스트가 이미 종료되어 있습니다.\n');
      }
      return finishExit(1, 'Ned 호스트가 실행 중이 아닙니다.\n');
    }
    try {
      if (cmd.action === 'status') {
        const st = await peer.call('cli/status', {}, AbortSignal.timeout(5000)) as CliHostStatus;
        const modeLabel = st.mode === 'tray' || st.mode === 'gui' ? '트레이 상주' : '백그라운드 자동 관리';
        return finishExit(0, [
          `Ned 호스트 상태: 실행 중 (${modeLabel})`,
          `버전: ${st.version}`,
          `연결된 CLI/ACP 클라이언트: ${st.cliPeers}개 (활성 세션 ${st.cliSessions}개)`,
          `전역 권한 모드: ${st.permissionMode}`,
          `OpenViking 지식: ${st.knowledgeStatus} (자동 기억 ${st.memoryEnabled ? '켜짐' : '꺼짐'})`,
        ].join('\n') + '\n');
      }
      const stopResult = await peer.call('cli/stop', { force: cmd.force }, AbortSignal.timeout(10000)) as { stopped: boolean; message?: string };
      if (!stopResult.stopped) {
        return finishExit(1, undefined, (stopResult.message ?? 'Ned 호스트를 종료할 수 없습니다.') + '\n');
      }
      return finishExit(0, 'Ned 호스트 종료를 요청했습니다.\n');
    } finally {
      peer.close();
    }
  }

  const hostExecutable = resolveHostExecutable();

  if (cmd.kind === 'models') {
    const peer = await ensureHostPeer(dataRoot, hostExecutable, cmd.noTray);
    try {
      const models = await peer.call('cli/models', {}, AbortSignal.timeout(10000)) as Array<{
        providerID: string;
        id: string;
        name: string;
        modelID: string;
        limit?: { context?: number; output?: number };
        capabilities?: Record<string, unknown>;
      }>;
      const filtered = cmd.provider
        ? models.filter(m => m.providerID === cmd.provider)
        : models;
      const lines: string[] = [];
      for (const m of filtered) {
        const key = `${m.providerID}/${m.id}`;
        lines.push(key);
        if (cmd.verbose) lines.push(JSON.stringify(m, null, 2));
      }
      return finishExit(0, lines.length ? lines.join(os.EOL) + os.EOL : '');
    } finally {
      peer.close();
    }
  }

  const resolveAgentScript = () => {
    if (process.env.NED_AGENT_SCRIPT) return path.resolve(process.env.NED_AGENT_SCRIPT);
    const resources = process.env.NED_RESOURCES_DIR
      ? path.resolve(process.env.NED_RESOURCES_DIR)
      : path.join(path.dirname(hostExecutable), 'resources');
    return path.join(resources, 'ned', 'agent.cjs');
  };

  const orcaSession = extractOrcaSessionContext(process.env);
  const orcaAttachFields = orcaSession.orcaContext
    ? {
        orcaContext: true,
        ...(orcaSession.orcaEnv ? { orcaEnv: orcaSession.orcaEnv } : {}),
        ...(orcaSession.orcaPathEntries ? { orcaPathEntries: orcaSession.orcaPathEntries } : {}),
      }
    : {};

  if (cmd.kind === 'acp') {
    const agentScript = resolveAgentScript();
    const peer = await ensureHostPeer(dataRoot, hostExecutable, cmd.noTray);
    let attached: CliAttachResult | undefined;
    let handedOff = false;
    try {
      const attachWith = (cwd: string) => peer.call('cli/attach', {
        cwd,
        pid: process.pid,
        clientKind: 'acp',
        ...(prepareMode ? { handoff: true } : {}),
        ...(cmd.permissionOverride ? { permissionOverride: cmd.permissionOverride } : {}),
        readOnly: cmd.readOnly,
        disableSubagents: cmd.disableSubagents,
        disableMemory: cmd.disableMemory,
        nonInteractive: cmd.nonInteractive,
        ...orcaAttachFields,
      } satisfies CliAttachParams, AbortSignal.timeout(15000)) as Promise<CliAttachResult>;

      try {
        attached = await attachWith(cmd.cwd);
      } catch {
        const probeDir = path.join(os.tmpdir(), 'ned-acp-probe');
        await mkdir(probeDir, { recursive: true });
        attached = await attachWith(probeDir);
      }

      const acpArgs = [agentScript, descriptorPath];
      const acpEnvSet = {
        ELECTRON_RUN_AS_NODE: '1',
        NED_ACP_CLI_TOKEN: attached.clientToken,
      };
      if (prepareMode) {
        emitPrepareSpec({
          action: 'exec',
          program: hostExecutable,
          cwd: attached.cwd,
          args: acpArgs,
          envSet: acpEnvSet,
          envRemove: [],
          keepHelper: false,
        });
        handedOff = true;
        return 0;
      }

      const child = spawn(hostExecutable, acpArgs, {
        cwd: attached.cwd,
        env: { ...process.env, ...acpEnvSet },
        stdio: 'inherit',
        windowsHide: true,
      });
      const exitCode = await new Promise<number>((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => {
          if (typeof code === 'number') resolve(code);
          else if (signal === 'SIGINT') resolve(130);
          else if (signal === 'SIGTERM') resolve(143);
          else resolve(1);
        });
      });
      return exitCode;
    } finally {
      if (attached && !handedOff) {
        await peer.call('cli/detach', {}, AbortSignal.timeout(3000)).catch(() => {});
      }
      peer.close();
    }
  }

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
      clientKind: cmd.kind === 'run' ? 'run' : 'tui',
      ...(cmd.permissionOverride ? { permissionOverride: cmd.permissionOverride } : {}),
      readOnly: cmd.readOnly,
      disableSubagents: cmd.disableSubagents,
      disableMemory: cmd.disableMemory,
      nonInteractive: cmd.nonInteractive,
      ...orcaAttachFields,
    };
    attached = await peer.call('cli/attach', attachParams, AbortSignal.timeout(15000)) as CliAttachResult;
    relay = new CliRelay({
      targetUrl: attached.sidecarUrl,
      clientToken: attached.clientToken,
      password: attached.sidecarPassword,
    });
    const relayUrl = await relay.start();
    const childArgs = buildOpenCodeCliArgs(cmd, relayUrl);
    const versionLabel = `Ned ${currentVersion()}`;

    if (prepareMode) {
      emitPrepareSpec({
        action: 'exec',
        program: opencodeBinary,
        cwd: attached.cwd,
        args: childArgs,
        envSet: buildOpenCodeCliEnvOverrides(dataRoot, attached.sidecarPassword, versionLabel),
        envRemove: ['ELECTRON_RUN_AS_NODE', 'OPENCODE_CONFIG_CONTENT'],
      });
      await waitForLeaseRelease();
      return 0;
    }

    const childEnv = buildOpenCodeCliEnv(dataRoot, attached.sidecarPassword, process.env, versionLabel);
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

const isBuiltCliEntry = typeof NED_CLI_ENTRY !== 'undefined' && NED_CLI_ENTRY === true;
if (isBuiltCliEntry && typeof process !== 'undefined' && Array.isArray(process.argv) && process.env.NED_CLI_NO_AUTORUN !== '1') {
  const rawArgs = process.argv.slice(2);
  const prepareMode = rawArgs[0] === '--internal-prepare';
  void runCli(rawArgs)
    .then(code => { process.exitCode = code; })
    .catch(error => {
      const msg = 'Ned CLI 오류: ' + (error instanceof Error ? error.message : String(error)) + '\n';
      if (prepareMode) emitPrepareSpec({ action: 'exit', code: 1, stderr: msg });
      else process.stderr.write(msg);
      process.exitCode = 1;
    });
}
