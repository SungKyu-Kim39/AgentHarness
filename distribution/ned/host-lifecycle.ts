export type HostMode = 'tray' | 'headless';

export interface HostLifecycleCallbacks {
  graceMs?: number;
  onIdleShutdown: () => void | Promise<void>;
  onStateChange?: (state: { mode: HostMode; pinned: boolean; cliPeers: number; graceActive: boolean }) => void;
}

/**
 * Pure lifecycle coordinator for the single-instance Ned Local AI Harness host.
 * Supports two clean modes:
 * - 'tray' (user launched Ned.exe directly): stays resident in the system tray until explicitly closed
 *   via the tray menu or `ned host stop`, keeping the engine warm for CLI/ACP clients.
 * - 'headless' (auto-started by `ned` CLI / `ned acp` / Orca): stays alive while any CLI/ACP peer is
 *   connected, and shuts down cleanly after a short grace period (default 30s) once the last peer leaves.
 */
export class HostLifecycle {
  private mode: HostMode;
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
      pinned: this.mode === 'tray',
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
    if (this.mode === 'tray' || this.cliPeers > 0) {
      this.clearGrace();
      return;
    }
    if (this.graceTimer) return;
    this.graceTimer = setTimeout(() => {
      this.graceTimer = undefined;
      if (!this.disposed && this.mode === 'headless' && this.cliPeers === 0) {
        void this.callbacks.onIdleShutdown();
      }
    }, this.graceMs);
    this.graceTimer.unref?.();
  }

  /** Promote an auto-started headless host into a user-pinned persistent tray host. */
  promoteToTray() {
    if (this.mode === 'tray') return;
    this.mode = 'tray';
    this.clearGrace();
    this.emit();
  }

  onCliPeersChanged(count: number) {
    const next = Math.max(0, count);
    if (next === this.cliPeers) return;
    this.cliPeers = next;
    if (this.cliPeers > 0) {
      this.clearGrace();
    } else if (this.mode === 'headless') {
      this.scheduleGraceIfIdle();
    }
    this.emit();
  }

  /** Arm initial idle timeout if headless host boots and no CLI/ACP peer connects. */
  armInitialHeadlessIdle() {
    if (this.mode === 'headless' && this.cliPeers === 0) {
      this.scheduleGraceIfIdle();
      this.emit();
    }
  }

  canStopImmediately(): { ok: boolean; reason?: string } {
    if (this.cliPeers > 0) {
      return { ok: false, reason: `활성 Ned CLI/ACP 클라이언트 ${this.cliPeers}개가 실행 중입니다. 세션을 종료한 뒤 다시 시도하거나 --force를 사용하세요.` };
    }
    return { ok: true };
  }

  dispose() {
    this.disposed = true;
    this.clearGrace();
  }
}
