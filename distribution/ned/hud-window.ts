import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, screen, session } from 'electron';
import type { HudSnapshot } from './hud-state';

const HUD_WIDTH = 430;
const HUD_HEIGHT_EMPTY = 112;
const HUD_HEIGHT_SINGLE = 132;
const HUD_ROW_HEIGHT = 62;
const HUD_CHROME_HEIGHT = 76;
const HUD_MAX_VISIBLE_ROWS = 4;

export function hudTargetHeight(sessionCount: number) {
  if (sessionCount <= 0) return HUD_HEIGHT_EMPTY;
  if (sessionCount === 1) return HUD_HEIGHT_SINGLE;
  const visible = Math.min(HUD_MAX_VISIBLE_ROWS, sessionCount);
  return HUD_CHROME_HEIGHT + visible * HUD_ROW_HEIGHT;
}

export function hudHtml(nonce: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'">
<title>Ned 상태 관제 바</title><style nonce="${nonce}">
:root{color-scheme:dark;font:12px/1.35 'Segoe UI',system-ui,sans-serif}
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#161922;color:#e8ecf5;user-select:none}
.card{display:flex;flex-direction:column;width:100%;height:100%;padding:8px 10px;border:1px solid #2b3142;border-radius:10px;background:#161922;gap:6px}
.top{display:flex;align-items:center;justify-content:space-between;gap:6px;-webkit-app-region:drag;flex-shrink:0}
.brand{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden}
.dot{width:8px;height:8px;border-radius:50%;background:#6b7280;flex-shrink:0}
.dot.sm{width:7px;height:7px}
.dot.waiting{background:#f59e0b}
.dot.streaming{background:#22c55e}
.dot.compacting{background:#38bdf8}
.dot.error{background:#ef4444}
.title{font-weight:700;font-size:12px;white-space:nowrap}
.chips{display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden}
.chip{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:600;background:#242a3a;color:#cbd5e1;white-space:nowrap}
.chip.rea{background:#4c1d95;color:#ede9fe}
.chip.plan{background:#1e3a5f;color:#dbeafe}
.chip.full{background:#3f2e12;color:#fde68a}
.chip.cli{background:#164e63;color:#a5f3fc}
.chip.active{background:#163829;color:#86efac}
.close{-webkit-app-region:no-drag;border:none;background:transparent;color:#94a3b8;font-size:14px;line-height:1;padding:2px 5px;border-radius:4px;cursor:pointer;flex-shrink:0}
.close:hover{background:#2a3142;color:#fff}
.sessions{display:flex;flex-direction:column;gap:5px;flex:1;min-height:0;overflow-y:auto;padding-right:2px}
.sessions::-webkit-scrollbar{width:5px}
.sessions::-webkit-scrollbar-thumb{background:#333b4f;border-radius:999px}
.empty{display:flex;align-items:center;justify-content:space-between;padding:8px 9px;border-radius:7px;background:#1c2130;color:#94a3b8;font-size:11px}
.session-row{display:flex;flex-direction:column;gap:3px;padding:6px 8px;border-radius:7px;background:#1c2130;border:1px solid #252b3b;flex-shrink:0}
.session-row.running{border-color:#2c4a3e}
.session-row.error{border-color:#5b232a}
.row-head{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.row-left{display:flex;align-items:center;gap:5px;min-width:0;overflow:hidden}
.proj{font-weight:600;font-size:11px;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:110px}
.status-text{font-size:11px;color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ctx-text{font-size:10px;color:#94a3b8;white-space:nowrap;flex-shrink:0}
.bar{width:100%;height:4px;border-radius:999px;background:#262c3d;overflow:hidden}
.fill{height:100%;width:0%;border-radius:999px;background:#3b82f6;transition:width 220ms ease}
.fill.warn{background:#f59e0b}
.fill.danger{background:#ef4444}
.row-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10px;color:#94a3b8;white-space:nowrap}
.row-meta-left{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.bottom{display:flex;align-items:center;justify-content:space-between;gap:6px;padding-top:4px;border-top:1px solid #242a3a;font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;flex-shrink:0}
.metric{overflow:hidden;text-overflow:ellipsis}
.metric strong{color:#e2e8f0;font-weight:600}
.metric.ok strong{color:#4ade80}
.metric.fail strong{color:#f87171}
.metric.warn strong{color:#fbbf24}
</style></head><body><div class="card">
  <div class="top">
    <div class="brand">
      <span id="dot" class="dot"></span>
      <span class="title">Ned</span>
      <div class="chips">
        <span id="permChip" class="chip">승인 요청</span>
        <span id="sessionChip" class="chip">세션 0</span>
      </div>
    </div>
    <button id="closeBtn" class="close" title="관제 바 숨기기 (Ned는 유지)">×</button>
  </div>
  <div id="sessionList" class="sessions"></div>
  <div class="bottom">
    <span id="subagents" class="metric">Subagent <strong>0</strong></span>
    <span id="edits" class="metric">수정 파일 <strong>0</strong></span>
    <span id="hook" class="metric">Hook <strong>미설정</strong></span>
    <span id="knowledge" class="metric">지식 <strong>대기</strong></span>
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
const hookLabel = status => {
  if (status === 'passed') return { text: '통과', cls: 'ok' };
  if (status === 'failed') return { text: '실패', cls: 'fail' };
  if (status === 'skipped') return { text: '건너뜀', cls: 'warn' };
  if (status === 'idle') return { text: '대기', cls: '' };
  return { text: '미설정', cls: '' };
};
const knowledgeLabel = k => {
  if (!k || k.status === 'disabled' || k.status === 'unconfigured') return '꺼짐';
  if (k.status === 'error') return '오류';
  if (k.status === 'starting') return '준비 중';
  return k.memoryEnabled ? '자동' : '준비';
};
const phaseText = (model, compact) => {
  const phase = model?.phase || 'idle';
  const elapsed = model?.startedAt ? Date.now() - model.startedAt : (model?.elapsedMs || 0);
  const name = model?.name ? model.name.slice(0, compact ? 14 : 20) : '모델';
  if (phase === 'waiting') return name + ' · 대기 ' + formatElapsed(elapsed);
  if (phase === 'streaming') return name + ' · 생성 ' + formatElapsed(elapsed);
  if (phase === 'compacting') return name + ' · 요약 ' + formatElapsed(elapsed);
  if (phase === 'error') return name + ' · 최근 오류';
  return '대기 중';
};
const setMetric = (el, label, value, cls) => {
  el.className = 'metric' + (cls ? ' ' + cls : '');
  el.textContent = '';
  el.append(document.createTextNode(label + ' '));
  const strong = document.createElement('strong');
  strong.textContent = value;
  el.append(strong);
};
const makeMetaItem = (label, value, cls) => {
  const span = document.createElement('span');
  setMetric(span, label, value, cls);
  return span;
};
function renderSessionRow(item, single) {
  const phase = item.model?.phase || 'idle';
  const row = document.createElement('div');
  row.className = 'session-row' + (phase === 'waiting' || phase === 'streaming' || phase === 'compacting' ? ' running' : phase === 'error' ? ' error' : '');

  const head = document.createElement('div');
  head.className = 'row-head';

  const left = document.createElement('div');
  left.className = 'row-left';

  const dot = document.createElement('span');
  dot.className = 'dot sm ' + phase;
  left.append(dot);

  if (item.origin === 'cli' || item.origin === 'acp') {
    const originChip = document.createElement('span');
    originChip.className = 'chip ' + (item.origin === 'acp' ? 'plan' : 'cli');
    originChip.textContent = item.origin === 'acp' ? 'ACP' : 'CLI';
    left.append(originChip);
  }

  const proj = document.createElement('span');
  proj.className = 'proj';
  proj.textContent = item.projectName || '세션';
  proj.title = item.projectName || item.id;
  left.append(proj);

  const modeChip = document.createElement('span');
  const mode = item.mode || 'build';
  modeChip.className = 'chip' + (mode === 'rea' ? ' rea' : mode === 'plan' ? ' plan' : '');
  modeChip.textContent = modeLabel(mode);
  left.append(modeChip);

  const status = document.createElement('span');
  status.className = 'status-text';
  status.textContent = phaseText(item.model, !single);
  left.append(status);

  const ctx = document.createElement('span');
  ctx.className = 'ctx-text';
  const pct = item.model?.contextPercent;
  if (typeof pct === 'number') {
    ctx.textContent = single
      ? pct.toFixed(1) + '% (' + formatTokens(item.model.promptTokens || 0) + '/' + formatTokens(item.model.contextLimit || 0) + ')'
      : pct.toFixed(1) + '%';
  } else if (typeof item.model?.promptTokens === 'number') {
    ctx.textContent = formatTokens(item.model.promptTokens) + ' tok';
  } else {
    ctx.textContent = '컨텍스트 대기';
  }

  head.append(left, ctx);

  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('div');
  if (typeof pct === 'number') {
    fill.style.width = Math.max(2, Math.min(100, pct)) + '%';
    fill.className = 'fill' + (pct >= 85 ? ' danger' : pct >= 70 ? ' warn' : '');
  } else {
    fill.style.width = '0%';
    fill.className = 'fill';
  }
  bar.append(fill);

  const meta = document.createElement('div');
  meta.className = 'row-meta';
  const metaLeft = document.createElement('div');
  metaLeft.className = 'row-meta-left';
  const sa = item.subagents || { running: 0, queued: 0, unconfirmed: 0 };
  metaLeft.append(
    makeMetaItem('Subagent', sa.running + (sa.queued ? '+' + sa.queued : ''), sa.running > 0 ? 'ok' : ''),
    makeMetaItem('수정 파일', String(item.editedFiles || 0), item.editedFiles > 0 ? 'ok' : ''),
  );
  const hk = hookLabel(item.hookStatus || item.lastHook?.status);
  const hookSpan = makeMetaItem('Hook', hk.text, hk.cls);
  if (item.lastHook?.name) hookSpan.title = item.lastHook.name + ' (' + item.lastHook.file + ')';
  meta.append(metaLeft, hookSpan);

  row.append(head, bar, meta);
  return row;
}
function render(data) {
  if (!data) return;
  latest = data;
  const phase = data.model?.phase || 'idle';
  $('dot').className = 'dot ' + phase;

  const perm = data.permissionMode || 'ask';
  $('permChip').textContent = permLabel(perm);
  $('permChip').className = 'chip' + (perm === 'full' ? ' full' : '');

  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const count = typeof data.sessionCount === 'number' ? data.sessionCount : sessions.length;
  const running = typeof data.runningSessions === 'number'
    ? data.runningSessions
    : sessions.filter(s => s.model && s.model.phase !== 'idle' && s.model.phase !== 'error').length;
  $('sessionChip').textContent = running > 0 ? ('세션 ' + count + ' · 실행 ' + running) : ('세션 ' + count);
  $('sessionChip').className = 'chip' + (running > 0 ? ' active' : '');

  const list = $('sessionList');
  const prevScroll = list.scrollTop;
  list.textContent = '';
  if (!sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    const left = document.createElement('span');
    left.textContent = phase !== 'idle' ? phaseText(data.model, false) : '연결된 대화 없음 · 대기 중';
    const right = document.createElement('span');
    right.textContent = typeof data.model?.contextPercent === 'number' ? (data.model.contextPercent.toFixed(1) + '%') : '컨텍스트 대기';
    empty.append(left, right);
    list.append(empty);
  } else {
    const single = sessions.length === 1;
    for (const item of sessions) list.append(renderSessionRow(item, single));
  }
  list.scrollTop = prevScroll;

  const sa = data.subagents || { running: 0, queued: 0, unconfirmed: 0 };
  setMetric($('subagents'), 'Subagent', sa.running + (sa.queued ? '+' + sa.queued : ''), sa.running > 0 ? 'ok' : '');
  setMetric($('edits'), '수정 파일', String(data.editedFiles || 0), (data.editedFiles || 0) > 0 ? 'ok' : '');
  const hk = hookLabel(data.hookStatus || data.lastHook?.status);
  setMetric($('hook'), 'Hook', hk.text, hk.cls);
  const kText = knowledgeLabel(data.knowledge);
  setMetric($('knowledge'), '지식', kText, data.knowledge?.status === 'error' ? 'fail' : data.knowledge?.status === 'ready' ? 'ok' : '');
}
$('closeBtn').onclick = () => { if (window.nedHud?.close) void window.nedHud.close(); };
if (window.nedHud) {
  window.nedHud.onUpdate(render);
  void window.nedHud.snapshot().then(render).catch(() => {});
  setInterval(() => {
    if (!latest) return;
    const active = (latest.model && latest.model.phase !== 'idle' && latest.model.phase !== 'error')
      || (Array.isArray(latest.sessions) && latest.sessions.some(s => s.model && s.model.phase !== 'idle' && s.model.phase !== 'error'));
    if (active) render(latest);
  }, 1000);
}
</script></body></html>`;
}

export class HudWindow {
  private window?: BrowserWindow;
  private unsubscribe?: () => void;
  private timer?: NodeJS.Timeout;
  private onVisibilityChange?: (visible: boolean) => void;
  private currentHeight = HUD_HEIGHT_EMPTY;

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

  private adjustHeight(win: BrowserWindow, sessionCount: number) {
    const nextHeight = hudTargetHeight(sessionCount);
    if (nextHeight === this.currentHeight) return;
    this.currentHeight = nextHeight;
    try {
      const bounds = win.getBounds();
      const area = screen.getDisplayMatching(bounds).workArea;
      const delta = nextHeight - bounds.height;
      const nextY = Math.max(area.y + 8, Math.min(area.y + area.height - nextHeight - 8, bounds.y - delta));
      win.setBounds({ x: bounds.x, y: nextY, width: bounds.width, height: nextHeight });
    } catch { /* ignore closing window */ }
  }

  open(getSnapshot: () => HudSnapshot, subscribe: (listener: () => void) => () => void, icon: string) {
    if (this.window && !this.window.isDestroyed()) {
      this.window.showInactive();
      return;
    }
    const nonce = randomBytes(18).toString('hex');
    const isolated = session.fromPartition('ned-hud-' + nonce, { cache: false });
    isolated.setPermissionRequestHandler((_contents, _permission, done) => done(false));

    const initial = getSnapshot();
    const width = HUD_WIDTH;
    const height = hudTargetHeight(initial.sessions?.length ?? 0);
    this.currentHeight = height;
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
        try {
          const snap = getSnapshot();
          this.adjustHeight(win, snap.sessions?.length ?? 0);
          win.webContents.send('ned-hud-update', snap);
        } catch { /* ignore closing window */ }
      }
    };

    ipcMain.removeHandler('ned-hud');
    ipcMain.handle('ned-hud', (event, action: string) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('관제 바 창에서만 사용할 수 있습니다.');
      }
      if (action === 'snapshot') {
        const snap = getSnapshot();
        this.adjustHeight(win, snap.sessions?.length ?? 0);
        return snap;
      }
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
