import path from 'node:path';
import type { ModelActivityEvent } from '../../src/main/model-gateway';
import type { HookStatusSummary } from '../post-edit-hooks';

export interface HudSnapshot {
  activeSession?: {
    id: string;
    projectName?: string;
    mode: string;
  };
  permissionMode: string;
  model: {
    name?: string;
    phase: 'idle' | 'waiting' | 'streaming' | 'compacting' | 'error';
    startedAt?: number;
    elapsedMs: number;
    activeRequests: number;
    promptTokens?: number;
    contextLimit?: number;
    contextPercent?: number;
  };
  subagents: {
    running: number;
    queued: number;
    unconfirmed: number;
  };
  editedFiles: number;
  lastHook?: {
    name?: string;
    file: string;
    status: 'passed' | 'failed' | 'skipped';
    passed: number;
    failed: number;
    at: number;
  };
  knowledge: {
    status: string;
    memoryEnabled: boolean;
  };
  updatedAt: number;
}

interface ActiveRequestEntry {
  model: string;
  phase: 'waiting' | 'streaming';
  compacting: boolean;
  startedAt: number;
  sessionId?: string;
}

interface UsageRecord {
  model: string;
  promptTokens: number;
  contextLimit?: number;
}

/**
 * In-memory metadata-only status aggregator for the lightweight Ned status HUD.
 * Never retains prompts, message bodies, file contents, or credentials.
 */
export class HudTracker {
  private activeSessionId?: string;
  private readonly activeRequests = new Map<string, ActiveRequestEntry>();
  private readonly usageBySession = new Map<string, UsageRecord>();
  private latestUsage?: UsageRecord;
  private readonly editedBySession = new Map<string, Set<string>>();
  private lastHook?: HookStatusSummary;
  private lastErrorAt?: number;
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  emit() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* listener errors must not disrupt runtime */ }
    }
  }

  onSessionActivated(sessionId: string) {
    this.activeSessionId = sessionId;
    this.emit();
  }

  onSessionDisconnected(sessionId: string) {
    this.usageBySession.delete(sessionId);
    this.editedBySession.delete(sessionId);
    if (this.activeSessionId === sessionId) this.activeSessionId = undefined;
    this.emit();
  }

  onFileEdited(sessionId: string, filePath: string) {
    let edited = this.editedBySession.get(sessionId);
    if (!edited) {
      edited = new Set<string>();
      this.editedBySession.set(sessionId, edited);
    }
    edited.add(filePath.replaceAll('\\', '/'));
    this.emit();
  }

  onHookResult(summary: HookStatusSummary) {
    this.lastHook = summary;
    this.emit();
  }

  onModelActivity(event: ModelActivityEvent) {
    const ownerSession = event.parentSessionId ?? event.sessionId;
    if (event.phase === 'waiting' || event.phase === 'streaming') {
      this.activeRequests.set(event.requestId, {
        model: event.model,
        phase: event.phase,
        compacting: event.compacting,
        startedAt: event.startedAt,
        sessionId: ownerSession,
      });
      this.lastErrorAt = undefined;
    } else {
      this.activeRequests.delete(event.requestId);
      if (event.phase === 'failed') {
        this.lastErrorAt = Date.now();
      } else if (event.phase === 'completed') {
        this.lastErrorAt = undefined;
        if (event.compacting) {
          // After compaction completes, drop the stale pre-compaction context high-water mark.
          if (ownerSession) this.usageBySession.delete(ownerSession);
          if (!ownerSession || ownerSession === this.activeSessionId) this.latestUsage = undefined;
        } else if (!event.parentSessionId && event.promptTokens !== undefined) {
          const record: UsageRecord = {
            model: event.model,
            promptTokens: event.promptTokens,
            ...(event.contextLimit ? { contextLimit: event.contextLimit } : {}),
          };
          if (event.sessionId) this.usageBySession.set(event.sessionId, record);
          this.latestUsage = record;
        }
      }
    }
    this.emit();
  }

  snapshot(state: {
    activeSessionId?: string;
    activeProject?: string;
    activeMode?: string;
    permissionMode: string;
    defaultModelName?: string;
    subagents: { running: number; queued: number; unconfirmed: number };
    knowledgeStatus: string;
    memoryEnabled: boolean;
    now?: number;
  }): HudSnapshot {
    const now = state.now ?? Date.now();
    const activeSessionId = 'activeSessionId' in state ? state.activeSessionId : this.activeSessionId;
    const runningList = [...this.activeRequests.values()];
    const primary = runningList.find(item => item.compacting)
      ?? runningList.find(item => item.phase === 'streaming')
      ?? runningList[0];

    let phase: HudSnapshot['model']['phase'] = 'idle';
    if (primary) {
      phase = primary.compacting ? 'compacting' : primary.phase;
    } else if (this.lastErrorAt && now - this.lastErrorAt < 15_000) {
      phase = 'error';
    }

    const usage = activeSessionId ? this.usageBySession.get(activeSessionId) : this.latestUsage;
    const contextPercent = usage?.contextLimit && usage.contextLimit > 0
      ? Math.min(100, Math.round((usage.promptTokens / usage.contextLimit) * 1000) / 10)
      : undefined;

    const editedCount = activeSessionId
      ? (this.editedBySession.get(activeSessionId)?.size ?? 0)
      : [...this.editedBySession.values()].reduce((sum, set) => sum + set.size, 0);

    return {
      ...(activeSessionId ? {
        activeSession: {
          id: activeSessionId,
          ...(state.activeProject ? { projectName: path.basename(state.activeProject) } : {}),
          mode: state.activeMode ?? 'build',
        },
      } : {}),
      permissionMode: state.permissionMode,
      model: {
        name: primary?.model ?? usage?.model ?? state.defaultModelName,
        phase,
        ...(primary ? { startedAt: primary.startedAt } : {}),
        elapsedMs: primary ? Math.max(0, now - primary.startedAt) : 0,
        activeRequests: runningList.length,
        ...(usage ? { promptTokens: usage.promptTokens } : {}),
        ...(usage?.contextLimit ? { contextLimit: usage.contextLimit } : {}),
        ...(contextPercent !== undefined ? { contextPercent } : {}),
      },
      subagents: state.subagents,
      editedFiles: editedCount,
      ...(this.lastHook ? {
        lastHook: {
          name: this.lastHook.lastName,
          file: this.lastHook.file,
          status: this.lastHook.status,
          passed: this.lastHook.passed,
          failed: this.lastHook.failed,
          at: this.lastHook.at,
        },
      } : {}),
      knowledge: {
        status: state.knowledgeStatus,
        memoryEnabled: state.memoryEnabled,
      },
      updatedAt: now,
    };
  }
}
