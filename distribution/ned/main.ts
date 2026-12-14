import { app, clipboard, dialog, safeStorage, Menu, Tray, nativeImage, shell } from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { prepareNative, getRuntime, replaceConfiguration } from '../native-control';
import { ConfigurationRestart } from './configuration-restart';
import { atomicJSON } from '../../src/main/config';
import { StartupWindow } from './startup-window';
import { OpenVikingStudio } from './studio';
import { selectPythonEnvironment } from './python-selector';
import { AgentOwner } from './owner';
import { migrateLegacy, migrationNeedsBootstrap } from './migration';
import { PermissionPolicy, permissionModes, type PermissionMode } from './permission-policy';
import { withTopmostDialogOwner } from './topmost-dialog';
import { UserMcpWindow } from './user-mcp-window';
import { HudWindow } from './hud-window';
import { HostLifecycle } from './host-lifecycle';
import { buildBackgroundHostArgs, NED_BACKGROUND_FLAG, NED_NO_TRAY_FLAG } from './cli-args';
declare const NED_VERSION: string;
app.setName('Ned');
app.setAppUserModelId('com.lig.ned');
const launchArgv = Array.isArray(process.argv) ? process.argv : [];
const isBackgroundArgv = (argv: readonly string[]) => argv.includes(NED_BACKGROUND_FLAG) || argv.includes('--headless');
const startHeadless = isBackgroundArgv(launchArgv);
const hideTray = launchArgv.includes(NED_NO_TRAY_FLAG) || launchArgv.includes('--no-tray');
for (const flag of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'disable-domain-reliability']) app.commandLine.appendSwitch(flag);
const appData = app.getPath('appData');
const root = path.join(appData, 'Ned');
// A migrated vault must use its copied Electron Local State encryption key.
// The initial copying process uses another profile, then exits before touching the vault.
const legacy = path.join(appData, 'L-Vibe');
const bootstrap = migrationNeedsBootstrap(legacy, root);
const launcherData = bootstrap ? path.join(process.env.LOCALAPPDATA ?? appData, 'Ned-Launcher') : root;
mkdirSync(launcherData, { recursive: true, mode: 0o700 }); app.setPath('userData', launcherData);
const resources = app.isPackaged ? process.resourcesPath : path.resolve(process.env.NED_DEV_RESOURCES ?? '.cache/ned/resources');
const headlessErrorFile = path.join(root, 'runtime', 'headless-startup-error.json');
let tray: Tray | undefined, owner: AgentOwner | undefined;
let hostReady = false;
let relaunchHeadlessAfterConfig = startHeadless;
let quitting = false, closed = false;
let trayMenu: Menu | undefined;
let refreshTrayStatus = () => {};
let openHud = () => {};
const lifecycle = new HostLifecycle(startHeadless ? 'headless' : 'tray', {
  onIdleShutdown: async () => {
    if (quitting || closed || configurationRestart.pending) return;
    try { await shutdown(); app.quit(); } catch { /* handled inside shutdown */ }
  },
  onStateChange: () => refreshTrayStatus(),
});
const configurationRestart = new ConfigurationRestart(replaceConfiguration, async () => {}, () => {
  if (!tray || tray.isDestroyed()) return;
  const pending = configurationRestart.pending;
  getRuntime().pauseApprovals(pending);
  const importing = trayMenu?.getMenuItemById('config-import');
  if (importing) importing.enabled = !configurationRestart.busy && !pending;
  const cancel = trayMenu?.getMenuItemById('config-restart-cancel');
  if (cancel) { cancel.visible = pending; cancel.enabled = !configurationRestart.busy; }
  refreshTrayStatus();
  if (trayMenu) tray.setContextMenu(trayMenu);
});
const startup = new StartupWindow();
const studio = new OpenVikingStudio(event => { void atomicJSON(path.join(root, 'openviking/studio-status.json'), { schemaVersion: 1, recordedAt: new Date().toISOString(), ...event }).catch(() => {}); });
const userMcpWindow = new UserMcpWindow();
const hudWindow = new HudWindow();
const messageBox = (options: Electron.MessageBoxOptions) => startup.duringDialog(() => withTopmostDialogOwner(owner => dialog.showMessageBox(owner, options)));
const openDialog = (options: Electron.OpenDialogOptions) => startup.duringDialog(() => withTopmostDialogOwner(owner => dialog.showOpenDialog(owner, options)));
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('window-all-closed', () => {});
app.on('second-instance', (_event, argv) => {
  if (Array.isArray(argv) && isBackgroundArgv(argv)) return;
  if (hostReady && !quitting && !closed) {
    lifecycle.promoteToTray();
    openHud();
    return;
  }
  void messageBox({ title: 'Ned', message: 'Ned 로컬 AI 하네스가 실행 중입니다. 알림 영역의 Ned 트레이 메뉴 또는 터미널(ned)을 사용하세요.' });
});
function errorMessage(error: unknown) {
  // Do not surface raw process/HTTP errors containing URLs, paths or credentials.
  return error instanceof Error && !/https?:\/\/|api.?key|Bearer |Basic /i.test(error.message) ? error.message.slice(0, 2000) : '서비스 상태를 확인하세요. 설정이나 키를 로그에 복사하지 마세요.';
}
async function recordHeadlessStartupError(code: string, message: string) {
  await mkdir(path.dirname(headlessErrorFile), { recursive: true, mode: 0o700 }).catch(() => {});
  await atomicJSON(headlessErrorFile, {
    schemaVersion: 1,
    recordedAt: new Date().toISOString(),
    code,
    message: message.slice(0, 1000),
  }).catch(() => {});
}
async function shutdown() {
  if (closed) return;
  quitting = true;
  lifecycle.dispose();
  try {
    hudWindow.close(); studio.close(); userMcpWindow.close(); await owner?.close(); await getRuntime().close();
    closed = true; startup.close(); tray?.destroy();
  } catch (error) {
    quitting = false;
    if (!startHeadless) await messageBox({ type: 'warning', title: 'Ned 종료', message: errorMessage(error) });
    throw error;
  }
}
app.on('before-quit', event => {
  if (closed) return;
  event.preventDefault();
  if (!quitting) void shutdown().then(() => app.quit()).catch(() => {});
});

async function finishPendingRestart(cleanExit: boolean) {
  const relaunchArgs = relaunchHeadlessAfterConfig ? buildBackgroundHostArgs(hideTray) : [];
  const relaunched = await configurationRestart.finish(cleanExit, shutdown, () => {
    if (relaunchArgs.length) app.relaunch({ args: relaunchArgs });
    else app.relaunch();
  });
  relaunchHeadlessAfterConfig = startHeadless;
  return relaunched;
}

const ZED_ACP_SNIPPET = JSON.stringify({
  agent_servers: {
    Ned: {
      command: 'ned',
      args: ['acp'],
    },
  },
}, null, 2);

async function start() {
  await app.whenReady();
  await rm(headlessErrorFile, { force: true }).catch(() => {});
  if (!startHeadless) {
    await startup.open(resources); startup.setPhase('migration');
  }
  await migrateLegacy(legacy, root);
  if (bootstrap) {
    closed = true; startup.close();
    if (startHeadless) app.relaunch({ args: buildBackgroundHostArgs(hideTray) });
    else app.relaunch();
    app.quit(); return;
  }
  await mkdir(root, { recursive: true, mode: 0o700 });
  await app.whenReady();
  const permissions = new PermissionPolicy(root); await permissions.load();
  const approve = async (message: string, detail: string, signal?: AbortSignal) => {
    if (configurationRestart.pending || detail.length > 60000) return false;
    const result = await messageBox({ type: 'question', title: 'Ned 승인', message, detail,
      buttons: ['거절', '이번만 승인'], defaultId: 0, cancelId: 0, noLink: true, signal });
    return !signal?.aborted && result.response === 1;
  };
  if (!startHeadless) startup.setPhase('configuration');
  const ready = await prepareNative({
    root, resources, cipher: safeStorage, approve, permissions, progress: (phase, detail) => { if (!startHeadless) startup.setPhase(phase, detail); },
    approveEdit: async (message, detail, signal) => {
      if (configurationRestart.pending || detail.length > 60000) return { approved: false, autoApproveRequest: false };
      const result = await messageBox({ type: 'question', title: 'Ned 파일 변경 승인', message, detail,
        buttons: ['거절', '이번 수정 승인', '현재 대화·프로젝트 자동 승인'], defaultId: 0, cancelId: 0, noLink: true, signal,
        checkboxLabel: '이번 요청의 파일 수정 자동 승인 (새 요청·중지·재시작 시 해제)', checkboxChecked: false });
      return { approved: !signal?.aborted && (result.response === 1 || result.response === 2), autoApproveRequest: !signal?.aborted && result.response === 1 && result.checkboxChecked, autoApproveSession: !signal?.aborted && result.response === 2 };
    },
    decide: async (message, stored) => {
      if (startHeadless) {
        await recordHeadlessStartupError(
          stored ? 'CONFIG_INVALID' : 'CONFIG_MISSING',
          stored
            ? '저장된 Ned 설정을 불러오지 못했습니다. Ned 앱을 실행해 설정 JSON을 다시 적용한 뒤 CLI를 실행하세요.'
            : 'Ned 초기 모델 설정이 없습니다. Ned 앱을 한 번 실행해 사내 LLM 설정 JSON을 가져온 뒤 CLI를 실행하세요.',
        );
        return 'cancel';
      }
      const buttons = stored ? ['다시 확인', '설정 JSON 가져와 교체', '종료'] : ['JSON 편집', '다시 확인', '설정 JSON 가져오기', '종료'];
      const result = await messageBox({ type: 'warning', title: 'Ned 설정', message, buttons, cancelId: buttons.length - 1, noLink: true });
      return stored ? (['retry', 'import', 'cancel'] as const)[result.response] : (['edit', 'retry', 'import', 'cancel'] as const)[result.response];
    },
    select: async () => {
      const result = await openDialog({ title: 'Ned 모델 설정 JSON 선택', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      return result.canceled ? undefined : result.filePaths[0];
    },
    edit: file => {
      if (process.platform === 'win32') execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/notepad.exe'), [file]);
      else void shell.openPath(file);
    },
  });
  if (!ready) { closed = true; startup.close(); app.quit(); return; }
  const runtime = getRuntime();
  runtime.setPythonSelector((project, environments, signal) => startup.duringDialog(() => selectPythonEnvironment(resources, project, environments, signal)),
    async (_project, signal) => {
      signal?.throwIfAborted();
      const result = await openDialog({ title: 'Conda 설치 루트 폴더 선택', buttonLabel: 'Conda 설치 폴더 선택', properties: ['openDirectory', 'dontAddToRecent'] });
      signal?.throwIfAborted(); return result.canceled ? undefined : result.filePaths[0];
    });
  const formatMemoryMenuLabel = () => {
    const { memory: mem, knowledge } = runtime.status();
    if (!mem?.enabled) return '자동 대화 기억 · 꺼짐 (설정 JSON으로 변경)';
    if (knowledge?.status === 'error') return '자동 대화 기억 · 오류 (OpenViking 상태 확인)';
    if (knowledge?.status === 'starting') return `자동 대화 기억 · 준비 중 (${mem.commitEveryTurns}턴마다 추출)`;
    if (knowledge?.status === 'disabled' || knowledge?.status === 'unconfigured') return '자동 대화 기억 · 꺼짐 (OpenViking 비활성)';
    return `자동 대화 기억 · 켜짐 (${mem.commitEveryTurns}턴마다 추출${mem.autoRecall ? ' · 자동 회상' : ' · 수동 검색'})`;
  };
  const updateMemoryMenu = () => {
    const item = trayMenu?.getMenuItemById('memory-status');
    if (item) item.label = formatMemoryMenuLabel();
    if (tray && !tray.isDestroyed() && trayMenu) tray.setContextMenu(trayMenu);
  };
  runtime.onKnowledgeChange(() => {
    if (runtime.status().knowledge?.status !== 'ready') studio.close();
    updateMemoryMenu();
  });
  if (!startHeadless) startup.setPhase('engine');
  const connection = await runtime.connection([path.join(resources, process.platform === 'win32' ? 'opencode-cli.exe' : 'opencode-cli')]);
  const confirmed = new Set<string>();
  owner = new AgentOwner(root, runtime, connection, async directory => {
    if (confirmed.has(directory) || runtime.isProjectAuthorized(directory)) {
      confirmed.add(directory);
      return true;
    }
    if (!await runtime.approveOperation('Ned 프로젝트 접근 승인', directory + '\n이 폴더 안의 읽기·검색을 허용합니다. 이후 동작은 선택한 Ned 권한 모드를 따릅니다.')) return false;
    confirmed.add(directory); return true;
  }, {
    onCliPeersChange: count => {
      lifecycle.onCliPeersChanged(count);
      if (count === 0 && configurationRestart.pending && !quitting) {
        void finishPendingRestart(true).then(restarted => { if (restarted) app.quit(); }).catch(() => {});
      }
    },
    getHostStatus: () => {
      const st = lifecycle.state();
      const rt = runtime.status();
      return {
        mode: st.mode,
        version: NED_VERSION,
        editorRunning: false,
        cliPeers: st.cliPeers,
        cliSessions: runtime.cliSessionCount(),
        permissionMode: permissions.mode,
        knowledgeStatus: rt.knowledge?.status ?? 'unconfigured',
        memoryEnabled: Boolean(rt.memory?.enabled),
      };
    },
    requestHostStop: async force => {
      const check = lifecycle.canStopImmediately();
      if (!check.ok && !force) {
        return { stopped: false, message: check.reason };
      }
      setTimeout(() => { void shutdown().then(() => app.quit()).catch(() => {}); }, 25);
      return { stopped: true };
    },
  });
  await owner.start();
  runtime.setEditorCheck((session, directory, proposal, signal) => owner!.checkBuffer(session, directory, proposal, signal));

  const icon = path.join(resources, 'ned', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  openHud = () => {
    if (quitting || configurationRestart.pending) return;
    hudWindow.open(() => runtime.hudSnapshot(), listener => runtime.onHudChange(listener), icon);
  };
  const updatePermissionMenu = () => {
    for (const mode of permissionModes) {
      const item = trayMenu?.getMenuItemById('permission-' + mode.value);
      if (item) item.checked = permissions.mode === mode.value;
    }
    const item = trayMenu?.getMenuItemById('permissions');
    if (item) item.label = '권한 · ' + permissionModes.find(mode => mode.value === permissions.mode)!.name;
    refreshTrayStatus();
    if (tray && !tray.isDestroyed() && trayMenu) tray.setContextMenu(trayMenu);
  };
  refreshTrayStatus = () => {
    if (!tray || tray.isDestroyed()) return;
    if (configurationRestart.pending) {
      tray.setToolTip('Ned · 설정 적용 대기: CLI/ACP 세션 종료 대기');
      return;
    }
    const st = lifecycle.state();
    const permName = permissionModes.find(mode => mode.value === permissions.mode)?.name ?? '승인 요청';
    if (st.cliPeers > 0) {
      tray.setToolTip(`Ned (연결 ${st.cliPeers}개) · ${permName}`);
    } else if (st.pinned) {
      tray.setToolTip(`Ned 로컬 AI 하네스 · ${permName}`);
    } else {
      tray.setToolTip(`Ned (백그라운드 대기) · ${permName}`);
    }
  };
  const setPermission = async (mode: PermissionMode) => {
    try { await runtime.setPermissionMode(mode); }
    catch (error) { await messageBox({ type: 'error', title: 'Ned 권한 설정', message: errorMessage(error) }); }
    updatePermissionMenu();
  };
  const exitFromTray = async () => {
    if (quitting || closed) return;
    const activeCli = owner?.cliPeerCount() ?? 0;
    if (activeCli > 0) {
      const choice = await messageBox({
        type: 'question',
        title: 'Ned 종료',
        message: `연결된 CLI/ACP 클라이언트가 ${activeCli}개 실행 중입니다.`,
        detail: '지금 종료하면 진행 중인 CLI·외부 편집기(Zed/Orca) 세션이 중단되고 OpenCode·OpenViking 호스트가 함께 종료됩니다.',
        buttons: ['취소', '종료'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (choice.response !== 1) return;
    }
    await shutdown();
    app.quit();
  };

  if (!hideTray) {
    tray = new Tray(nativeImage.createFromPath(icon)); tray.setToolTip('Ned');
    tray.on('double-click', openHud);
    permissions.onChange(updatePermissionMenu);
    const updateHudMenu = (visible: boolean) => {
      const item = trayMenu?.getMenuItemById('hud-toggle');
      if (item) item.checked = visible;
      if (tray && !tray.isDestroyed() && trayMenu) tray.setContextMenu(trayMenu);
    };
    hudWindow.setVisibilityListener(updateHudMenu);
    trayMenu = Menu.buildFromTemplate([
      { label: 'Ned ' + NED_VERSION + ' · Local AI Harness (CLI · ACP)', enabled: false },
      { id: 'hud-toggle', label: '상태 관제 바 표시', type: 'checkbox', checked: false, click: () => {
        if (quitting || configurationRestart.pending) return;
        hudWindow.toggle(() => runtime.hudSnapshot(), listener => runtime.onHudChange(listener), icon);
      } },
      { label: 'OpenViking Studio 열기', click: async () => {
        try {
          if (quitting || configurationRestart.pending) return;
          const studioConn = await runtime.studioConnection();
          if (!quitting && !configurationRestart.pending) await studio.open(studioConn, icon);
        }
        catch (error) { await messageBox({ type: 'warning', title: 'Ned · OpenViking Studio', message: errorMessage(error) }); }
      } },
      { label: '사용자 MCP 관리', click: () => { if (!quitting && !configurationRestart.pending) userMcpWindow.open(runtime.userMcp, icon); } },
      { id: 'permissions', label: '권한', submenu: [
        ...permissionModes.map(mode => ({ id: 'permission-' + mode.value, label: mode.name, type: 'radio' as const, checked: permissions.mode === mode.value, click: () => setPermission(mode.value) })),
        { type: 'separator' },
        { label: '선택한 모드는 업데이트·재시작 후에도 유지됩니다.', enabled: false },
        { label: '전체 권한: 지원 도구의 승인창 생략', enabled: false },
      ] },
      { label: '모든 자동 승인 해제 · 승인 요청으로 전환', click: async () => {
        confirmed.clear();
        owner?.clearAuthorized();
        runtime.downgradeCliOverridesToAsk();
        await runtime.revokeProjectApprovals().catch(() => {});
        await setPermission('ask');
      } },
      {
        id: 'memory-status',
        label: formatMemoryMenuLabel(),
        enabled: false,
      },
      { type: 'separator' },
      { label: 'Zed 외부 에이전트(ACP) 설정 복사', click: () => {
        clipboard.writeText(ZED_ACP_SNIPPET);
        void messageBox({
          title: 'Zed 외부 에이전트 설정 복사 완료',
          message: '순정 Zed의 settings.json에 붙여넣을 Ned ACP 설정을 클립보드에 복사했습니다.',
          detail: ZED_ACP_SNIPPET + '\n\n터미널에서는 "ned", Orca에서는 에이전트 유형 opencode · 명령 "ned"로 바로 사용할 수 있습니다.',
        });
      } },
      { label: '사용 안내', submenu: [
        { label: '설치와 첫 실행', click: () => { void shell.openPath(path.join(resources, 'ned/offline-setup.md')); } },
        { label: 'CLI · Zed · Orca 연결 안내', click: () => { void shell.openPath(path.join(resources, 'ned/cli-guide.md')); } },
        { label: 'Ned 통합 사용 가이드', click: () => { void shell.openPath(path.join(resources, 'ned/ned-user-guide.md')); } },
        { label: '사용자 스킬·MCP 등록', click: () => { void shell.openPath(path.join(resources, 'ned/extension-guide.md')); } },
        { label: NED_VERSION.split(' ')[0] + ' 변경 사항', click: () => { void shell.openPath(path.join(resources, 'ned/changes-' + NED_VERSION.split(' ')[0] + '.md')); } },
      ] },
      { id: 'config-import', label: '설정 JSON 가져와 적용 (자동 재시작)', click: async () => {
        if (configurationRestart.busy || configurationRestart.pending) return;
        const result = await openDialog({ title: '설정 JSON 가져오기 · 적용 후 자동 재시작', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (result.canceled) return;
        try {
          const text = await readFile(result.filePaths[0], 'utf8');
          const activeCli = owner?.cliPeerCount() ?? 0;
          relaunchHeadlessAfterConfig = lifecycle.state().mode === 'headless';
          if (activeCli === 0) {
            await configurationRestart.import(text);
            if (await finishPendingRestart(true)) app.quit();
          } else {
            const choice = await messageBox({
              type: 'question',
              title: 'Ned 설정 적용',
              message: `연결된 CLI/ACP 클라이언트가 ${activeCli}개 있습니다.`,
              detail: '새 설정을 안전하게 저장한 뒤 모든 클라이언트가 종료되면 자동 재시작하거나, 지금 즉시 연결을 정리하고 재시작할 수 있습니다.',
              buttons: ['취소', '세션 종료 후 자동 재시작', '지금 즉시 재시작'],
              defaultId: 1,
              cancelId: 0,
            });
            if (choice.response === 0) return;
            await configurationRestart.import(text);
            if (choice.response === 2) {
              if (await finishPendingRestart(true)) app.quit();
            }
          }
        } catch (error) { await messageBox({ type: 'error', title: 'Ned 설정', message: errorMessage(error) }); }
      } },
      { id: 'config-restart-cancel', label: '설정 적용 재시작 대기 취소', visible: false, click: () => configurationRestart.cancel() },
      { type: 'separator' },
      { label: 'Ned 종료', click: () => { void exitFromTray().catch(() => {}); } },
    ]);
    tray.setContextMenu(trayMenu);
    updatePermissionMenu();
    updateMemoryMenu();
  }

  hostReady = true;
  if (startHeadless) {
    lifecycle.armInitialHeadlessIdle();
  } else {
    void startup.saveTiming(root);
    startup.close();
    openHud();
  }
}
start().catch(async error => {
  await app.whenReady();
  startup.close();
  if (startHeadless) {
    await recordHeadlessStartupError('HOST_STARTUP_FAILED', errorMessage(error));
  } else {
    await messageBox({ type: 'error', title: 'Ned 시작 실패', message: errorMessage(error) });
  }
  try { hudWindow.close(); studio.close(); userMcpWindow.close(); await owner?.close(); await getRuntime().close(); } catch {}
  closed = true; app.quit();
});
