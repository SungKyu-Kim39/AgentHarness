export type HostMode = 'gui' | 'headless';

export interface HostLifecycleCallbacks {
  graceMs?: number;
  onIdleShutdown: () => void | Promise<void>;
  onStateChange?: (state: { mode: HostMode; editorRunning: boolean; cliPeers: number; graceActive: boolean }) => void;
}

/**
 * Pure lifecycle coordinator for the single-instance Ned host.
 * Supports GUI-only, Headless-only, and hybrid GUI + CLI coexistence:
 * - Closing Zed while CLI peers are active transitions to headless mode instead of terminating CLI turns.
 * - Reaching 0 CLI peers without Zed schedules a grace timer (default 30s) before shutting down,
 *   avoiding cold restarts when an orchestrator like Orca dispatches back-to-back tasks.
 */
export class HostLifecycle {
  private mode: HostMode;
  private editorRunning = false;
  private cliPeers = 0;
  private graceTimer?: NodeJS.Timeout;
  private readonly graceMs: number;
  private disposed = false;

  constructor(initialMode: HostMode, private readonly callbacks: HostLifecycleCallbacks) {
    this.mode = initialMode;
    this.graceMs = callbacks.graceMs ?? 30_000;
  }

  state() {
    return {
      mode: this.mode,
      editorRunning: this.editorRunning,
      cliPeers: this.cliPeers,
      graceActive: Boolean(this.graceTimer),
    };
  }

  private emit() {
    this.callbacks.onStateChange?.(this.state());
  }

  private clearGrace() {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = undefined;
    }
  }

  private scheduleGraceIfIdle() {
    if (this.disposed) return;
    if (this.editorRunning || this.cliPeers > 0) {
      this.clearGrace();
      return;
    }
    if (this.graceTimer) return;
    this.graceTimer = setTimeout(() => {
      this.graceTimer = undefined;
      if (!this.disposed && !this.editorRunning && this.cliPeers === 0) {
        void this.callbacks.onIdleShutdown();
      }
    }, this.graceMs);
    this.graceTimer.unref?.();
  }

  onEditorStarted() {
    this.mode = 'gui';
    this.editorRunning = true;
    this.clearGrace();
    this.emit();
  }

  /**
   * Called when Zed closes.
   * Returns 'shutdown-now' if no CLI peers remain and the host should shut down immediately;
   * returns 'keep-headless' if CLI peers are still active and the host must stay alive.
   */
  onEditorClosed(): 'shutdown-now' | 'keep-headless' {
    this.editorRunning = false;
    if (this.cliPeers > 0) {
      this.mode = 'headless';
      this.clearGrace();
      this.emit();
      return 'keep-headless';
    }
    this.clearGrace();
    this.emit();
    return 'shutdown-now';
  }

  onCliPeersChanged(count: number) {
    const next = Math.max(0, count);
    if (next === this.cliPeers) return;
    this.cliPeers = next;
    if (this.cliPeers > 0) {
      this.clearGrace();
    } else if (!this.editorRunning) {
      this.scheduleGraceIfIdle();
    }
    this.emit();
  }

  /** Arm initial idle timeout if headless host boots and no CLI peer connects. */
  armInitialHeadlessIdle() {
    if (this.mode === 'headless' && !this.editorRunning && this.cliPeers === 0) {
      this.scheduleGraceIfIdle();
      this.emit();
    }
  }

  canStopImmediately(): { ok: boolean; reason?: string } {
    if (this.editorRunning) {
      return { ok: false, reason: 'Zed 편집기가 실행 중입니다. 편집기 창을 먼저 닫아 주세요.' };
    }
    if (this.cliPeers > 0) {
      return { ok: false, reason: `활성 Ned CLI 터미널 ${this.cliPeers}개가 실행 중입니다. 터미널을 종료한 뒤 다시 시도하세요.` };
    }
    return { ok: true };
  }

  dispose() {
    this.disposed = true;
    this.clearGrace();
  }
}
