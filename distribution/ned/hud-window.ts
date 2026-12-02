import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, screen, session } from 'electron';
import type { HudSnapshot } from './hud-state';

function hudHtml(nonce: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'">
<title>Ned 상태 관제 바</title><style nonce="${nonce}">
:root{color-scheme:dark;font:12px/1.4 'Segoe UI',system-ui,sans-serif}
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#161922;color:#e8ecf5;user-select:none}
.card{display:flex;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:9px 11px;border:1px solid #2b3142;border-radius:10px;background:#161922}
.top{display:flex;align-items:center;justify-content:space-between;gap:6px;-webkit-app-region:drag}
.brand{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden}
.dot{width:8px;height:8px;border-radius:50%;background:#6b7280;flex-shrink:0}
.dot.waiting{background:#f59e0b}
.dot.streaming{background:#22c55e}
.dot.compacting{background:#38bdf8}
.dot.error{background:#ef4444}
.title{font-weight:700;font-size:12px;white-space:nowrap}
.chips{display:flex;align-items:center;gap:4px;min-width:0}
.chip{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:600;background:#242a3a;color:#cbd5e1;white-space:nowrap}
.chip.rea{background:#4c1d95;color:#ede9fe}
.chip.plan{background:#1e3a5f;color:#dbeafe}
.chip.full{background:#3f2e12;color:#fde68a}
.close{-webkit-app-region:no-drag;border:none;background:transparent;color:#94a3b8;font-size:14px;line-height:1;padding:2px 5px;border-radius:4px;cursor:pointer}
.close:hover{background:#2a3142;color:#fff}
.meter-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;font-size:11px;color:#cbd5e1}
.status-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.bar{width:100%;height:6px;border-radius:999px;background:#262c3d;overflow:hidden;margin:4px 0}
.fill{height:100%;width:0%;border-radius:999px;background:#3b82f6;transition:width 220ms ease}
.fill.warn{background:#f59e0b}
.fill.danger{background:#ef4444}
.bottom{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden}
.metric{overflow:hidden;text-overflow:ellipsis}
.metric strong{color:#e2e8f0;font-weight:600}
.metric.ok strong{color:#4ade80}
.metric.fail strong{color:#f87171}
</style></head><body><div class="card">
  <div class="top">
    <div class="brand">
      <span id="dot" class="dot"></span>
      <span class="title">Ned</span>
      <div class="chips">
        <span id="modeChip" class="chip">Build</span>
        <span id="permChip" class="chip">승인 요청</span>
      </div>
    </div>
    <button id="closeBtn" class="close" title="관제 바 숨기기 (Ned는 유지)">×</button>
  </div>
  <div>
    <div class="meter-row">
      <span id="modelStatus" class="status-text">대기 중</span>
      <span id="contextText">컨텍스트 대기</span>
    </div>
    <div class="bar"><div id="contextFill" class="fill"></div></div>
  </div>
  <div class="bottom">
    <span id="subagents" class="metric">하위 <strong>0</strong></span>
    <span id="edits" class="metric">변경 <strong>0</strong></span>
    <span id="hook" class="metric">훅 <strong>-</strong></span>
    <span id="knowledge" class="metric">기억 <strong>대기</strong></span>
  </div>
</div>
<script nonce="${nonce}">
const $ = id => document.getElementById(id);
let latest = null;
const formatTokens = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
const formatElapsed = ms => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return sec + '초';
  return Math.floor(sec / 60) + '분 ' + (sec % 60) + '초';
};
const permLabel = mode => mode === 'full' ? '전체 권한' : mode === 'edits' ? '파일 자동' : '승인 요청';
const modeLabel = mode => mode === 'rea' ? 'REA' : mode === 'plan' ? 'Plan' : 'Build';
const knowledgeLabel = k => {
  if (!k || k.status === 'disabled' || k.status === 'unconfigured') return '꺼짐';
  if (k.status === 'error') return '오류';
  if (k.status === 'starting') return '준비 중';
  return k.memoryEnabled ? '자동' : '준비';
};
function render(data) {
  if (!data) return;
  latest = data;
  const phase = data.model?.phase || 'idle';
  $('dot').className = 'dot ' + phase;
  const mode = data.activeSession?.mode || 'build';
  $('modeChip').textContent = modeLabel(mode);
  $('modeChip').className = 'chip' + (mode === 'rea' ? ' rea' : mode === 'plan' ? ' plan' : '');
  const perm = data.permissionMode || 'ask';
  $('permChip').textContent = permLabel(perm);
  $('permChip').className = 'chip' + (perm === 'full' ? ' full' : '');

  const elapsed = data.model?.startedAt ? Date.now() - data.model.startedAt : (data.model?.elapsedMs || 0);
  const modelName = data.model?.name ? data.model.name.slice(0, 22) : '모델';
  if (phase === 'waiting') $('modelStatus').textContent = modelName + ' · 서버 대기 ' + formatElapsed(elapsed);
  else if (phase === 'streaming') $('modelStatus').textContent = modelName + ' · 생성 중 ' + formatElapsed(elapsed);
  else if (phase === 'compacting') $('modelStatus').textContent = modelName + ' · 요약 중 ' + formatElapsed(elapsed);
  else if (phase === 'error') $('modelStatus').textContent = modelName + ' · 최근 오류';
  else $('modelStatus').textContent = (data.activeSession?.projectName ? data.activeSession.projectName + ' · ' : '') + '대기 중';

  const pct = data.model?.contextPercent;
  const fill = $('contextFill');
  if (typeof pct === 'number') {
    $('contextText').textContent = pct.toFixed(1) + '% (' + formatTokens(data.model.promptTokens || 0) + '/' + formatTokens(data.model.contextLimit || 0) + ')';
    fill.style.width = Math.max(2, Math.min(100, pct)) + '%';
    fill.className = 'fill' + (pct >= 85 ? ' danger' : pct >= 70 ? ' warn' : '');
  } else if (typeof data.model?.promptTokens === 'number') {
    $('contextText').textContent = formatTokens(data.model.promptTokens) + ' tok';
    fill.style.width = '0%';
    fill.className = 'fill';
  } else {
    $('contextText').textContent = '컨텍스트 대기';
    fill.style.width = '0%';
    fill.className = 'fill';
  }

  const sa = data.subagents || { running: 0, queued: 0, unconfirmed: 0 };
  $('subagents').innerHTML = '하위 <strong>' + sa.running + (sa.queued ? '+' + sa.queued : '') + '</strong>';
  $('edits').innerHTML = '변경 <strong>' + (data.editedFiles || 0) + '</strong>';
  const hook = data.lastHook;
  const hookEl = $('hook');
  if (!hook) { hookEl.className = 'metric'; hookEl.innerHTML = '훅 <strong>-</strong>'; }
  else if (hook.status === 'failed') { hookEl.className = 'metric fail'; hookEl.innerHTML = '훅 <strong>실패</strong>'; }
  else if (hook.status === 'passed') { hookEl.className = 'metric ok'; hookEl.innerHTML = '훅 <strong>통과</strong>'; }
  else { hookEl.className = 'metric'; hookEl.innerHTML = '훅 <strong>건너뜀</strong>'; }
  const kEl = $('knowledge');
  const kText = knowledgeLabel(data.knowledge);
  kEl.className = 'metric' + (data.knowledge?.status === 'error' ? ' fail' : data.knowledge?.status === 'ready' ? ' ok' : '');
  kEl.innerHTML = '기억 <strong>' + kText + '</strong>';
}
$('closeBtn').onclick = () => { if (window.nedHud?.close) void window.nedHud.close(); };
if (window.nedHud) {
  window.nedHud.onUpdate(render);
  void window.nedHud.snapshot().then(render).catch(() => {});
  setInterval(() => { if (latest && latest.model && latest.model.phase !== 'idle' && latest.model.phase !== 'error') render(latest); }, 1000);
}
</script></body></html>`;
}

export class HudWindow {
  private window?: BrowserWindow;
  private unsubscribe?: () => void;
  private timer?: NodeJS.Timeout;
  private onVisibilityChange?: (visible: boolean) => void;

  isOpen() {
    return Boolean(this.window && !this.window.isDestroyed());
  }

  setVisibilityListener(listener: (visible: boolean) => void) {
    this.onVisibilityChange = listener;
  }

  toggle(getSnapshot: () => HudSnapshot, subscribe: (listener: () => void) => () => void, icon: string) {
    if (this.isOpen()) {
      this.close();
      return false;
    }
    this.open(getSnapshot, subscribe, icon);
    return true;
  }

  open(getSnapshot: () => HudSnapshot, subscribe: (listener: () => void) => () => void, icon: string) {
    if (this.window && !this.window.isDestroyed()) {
      this.window.showInactive();
      return;
    }
    const nonce = randomBytes(18).toString('hex');
    const isolated = session.fromPartition('ned-hud-' + nonce, { cache: false });
    isolated.setPermissionRequestHandler((_contents, _permission, done) => done(false));

    const width = 390;
    const height = 114;
    const area = screen.getPrimaryDisplay().workArea;
    const x = Math.max(area.x + 12, area.x + area.width - width - 16);
    const y = Math.max(area.y + 12, area.y + area.height - height - 16);

    const win = new BrowserWindow({
      title: 'Ned 상태 관제 바',
      width,
      height,
      x,
      y,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#161922',
      icon,
      webPreferences: {
        preload: path.join(app.getAppPath(), 'hud-preload.cjs'),
        session: isolated,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
      },
    });
    this.window = win;
    win.removeMenu();
    win.setAlwaysOnTop(true, 'floating');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('will-redirect', event => event.preventDefault());

    const push = () => {
      if (!win.isDestroyed()) {
        try { win.webContents.send('ned-hud-update', getSnapshot()); } catch { /* ignore closing window */ }
      }
    };

    ipcMain.removeHandler('ned-hud');
    ipcMain.handle('ned-hud', (event, action: string) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('관제 바 창에서만 사용할 수 있습니다.');
      }
      if (action === 'snapshot') return getSnapshot();
      if (action === 'close') { this.close(); return true; }
      throw new Error('지원하지 않는 관제 바 요청입니다.');
    });

    this.unsubscribe = subscribe(push);
    this.timer = setInterval(push, 1000);
    this.timer.unref();

    win.once('closed', () => {
      if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      ipcMain.removeHandler('ned-hud');
      this.window = undefined;
      this.onVisibilityChange?.(false);
      void isolated.clearStorageData().catch(() => {});
    });

    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(hudHtml(nonce)))
      .then(() => {
        if (!win.isDestroyed()) {
          win.showInactive();
          this.onVisibilityChange?.(true);
          push();
        }
      }, () => this.close());
  }

  close() {
    if (this.window && !this.window.isDestroyed()) this.window.close();
  }
}
