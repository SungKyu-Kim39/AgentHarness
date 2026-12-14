import path from 'node:path';
import type { ModelActivityEvent } from '../../src/main/model-gateway';
import type { HookStatusSummary } from '../post-edit-hooks';

export type HudHookState = 'unconfigured' | 'idle' | 'passed' | 'failed' | 'skipped';

export interface HudSessionDescriptor {
  id: string;
  project?: string;
  mode?: string;
  origin?: 'zed' | 'cli' | 'acp';
  hooksConfigured?: boolean;
  subagents?: {
    running: number;
    queued: number;
    unconfirmed: number;
  };
}

export interface HudHookView {
  name?: string;
  file: string;
  status: 'passed' | 'failed' | 'skipped';
  passed: number;
  failed: number;
  at: number;
}

export interface HudSessionSnapshot {
  id: string;
  projectName?: string;
  mode: string;
  origin?: 'zed' | 'cli' | 'acp';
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
  hookStatus: HudHookState;
  lastHook?: HudHookView;
}

export interface HudSnapshot {
  activeSession?: {
    id: string;
    projectName?: string;
    mode: string;
  };
  sessions: HudSessionSnapshot[];
  sessionCount: number;
  runningSessions: number;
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
  hookStatus: HudHookState;
  lastHook?: HudHookView;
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

function normalizeProjectKey(project: string) {
  return process.platform === 'win32' ? project.toLowerCase() : project;
}

function toHookView(summary: HookStatusSummary): HudHookView {
  return {
    name: summary.lastName,
    file: summary.file,
    status: summary.status,
    passed: summary.passed,
    failed: summary.failed,
    at: summary.at,
  };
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
  private readonly lastErrorBySession = new Map<string, number>();
  private readonly lastHookBySession = new Map<string, HookStatusSummary>();
  private readonly lastHookByProject = new Map<string, HookStatusSummary>();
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

  onSessionTouched(sessionId: string) {
    this.activeSessionId = sessionId;
    this.emit();
  }

  onSessionDisconnected(sessionId: string) {
    this.usageBySession.delete(sessionId);
    this.editedBySession.delete(sessionId);
    this.lastErrorBySession.delete(sessionId);
    this.lastHookBySession.delete(sessionId);
    if (this.activeSessionId === sessionId) this.activeSessionId = undefined;
    this.emit();
  }

  onFileEdited(sessionId: string, filePath: string) {
    this.activeSessionId = sessionId;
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
    if (summary.session) {
      this.lastHookBySession.set(summary.session, summary);
    } else if (summary.project) {
      this.lastHookByProject.set(normalizeProjectKey(summary.project), summary);
    }
    this.emit();
  }

  onModelActivity(event: ModelActivityEvent) {
    const ownerSession = event.parentSessionId ?? event.sessionId;
    if (event.phase === 'waiting' || event.phase === 'streaming') {
      if (ownerSession) {
        this.activeSessionId = ownerSession;
        this.lastErrorBySession.delete(ownerSession);
      }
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
        const failedAt = Date.now();
        this.lastErrorAt = failedAt;
        if (ownerSession) this.lastErrorBySession.set(ownerSession, failedAt);
      } else if (event.phase === 'completed') {
        this.lastErrorAt = undefined;
        if (ownerSession) this.lastErrorBySession.delete(ownerSession);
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
    sessions?: HudSessionDescriptor[];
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
    const descriptors: HudSessionDescriptor[] = state.sessions
      ? state.sessions
      : (state.activeSessionId
        ? [{
            id: state.activeSessionId,
            project: state.activeProject,
            mode: state.activeMode,
            subagents: state.subagents,
          }]
        : []);

    const runningList = [...this.activeRequests.values()];
    const pickPrimary = (list: ActiveRequestEntry[]) =>
      list.find(item => item.compacting)
      ?? list.find(item => item.phase === 'streaming')
      ?? list[0];

    const sessions: HudSessionSnapshot[] = descriptors.map(descriptor => {
      const sessionRequests = runningList.filter(item =>
        item.sessionId === descriptor.id || (!item.sessionId && descriptors.length === 1),
      );
      const sessionPrimary = pickPrimary(sessionRequests);
      const sessionErrorAt = this.lastErrorBySession.get(descriptor.id);
      let sessionPhase: HudSessionSnapshot['model']['phase'] = 'idle';
      if (sessionPrimary) {
        sessionPhase = sessionPrimary.compacting ? 'compacting' : sessionPrimary.phase;
      } else if (sessionErrorAt && now - sessionErrorAt < 15_000) {
        sessionPhase = 'error';
      }

      const usage = this.usageBySession.get(descriptor.id);
      const contextPercent = usage?.contextLimit && usage.contextLimit > 0
        ? Math.min(100, Math.round((usage.promptTokens / usage.contextLimit) * 1000) / 10)
        : undefined;

      const hookSummary = this.lastHookBySession.get(descriptor.id)
        ?? (descriptor.project ? this.lastHookByProject.get(normalizeProjectKey(descriptor.project)) : undefined);
      const hookStatus: HudHookState = hookSummary
        ? hookSummary.status
        : (descriptor.hooksConfigured ? 'idle' : 'unconfigured');

      return {
        id: descriptor.id,
        ...(descriptor.project ? { projectName: path.basename(descriptor.project) } : {}),
        mode: descriptor.mode ?? 'build',
        ...(descriptor.origin ? { origin: descriptor.origin } : {}),
        model: {
          name: sessionPrimary?.model ?? usage?.model ?? state.defaultModelName,
          phase: sessionPhase,
          ...(sessionPrimary ? { startedAt: sessionPrimary.startedAt } : {}),
          elapsedMs: sessionPrimary ? Math.max(0, now - sessionPrimary.startedAt) : 0,
          activeRequests: sessionRequests.length,
          ...(usage ? { promptTokens: usage.promptTokens } : {}),
          ...(usage?.contextLimit ? { contextLimit: usage.contextLimit } : {}),
          ...(contextPercent !== undefined ? { contextPercent } : {}),
        },
        subagents: descriptor.subagents ?? { running: 0, queued: 0, unconfirmed: 0 },
        editedFiles: this.editedBySession.get(descriptor.id)?.size ?? 0,
        hookStatus,
        ...(hookSummary ? { lastHook: toHookView(hookSummary) } : {}),
      };
    });

    const primary = pickPrimary(runningList);
    const activeSessionEntry =
      (primary?.sessionId ? sessions.find(item => item.id === primary.sessionId) : undefined)
      ?? (this.activeSessionId ? sessions.find(item => item.id === this.activeSessionId) : undefined)
      ?? (state.activeSessionId ? sessions.find(item => item.id === state.activeSessionId) : undefined)
      ?? sessions.at(-1);

    let phase: HudSnapshot['model']['phase'] = 'idle';
    if (primary) {
      phase = primary.compacting ? 'compacting' : primary.phase;
    } else if (this.lastErrorAt && now - this.lastErrorAt < 15_000) {
      phase = 'error';
    }

    const usage = activeSessionEntry
      ? this.usageBySession.get(activeSessionEntry.id)
      : this.latestUsage;
    const contextPercent = usage?.contextLimit && usage.contextLimit > 0
      ? Math.min(100, Math.round((usage.promptTokens / usage.contextLimit) * 1000) / 10)
      : undefined;

    const editedCount = sessions.length
      ? sessions.reduce((sum, item) => sum + item.editedFiles, 0)
      : [...this.editedBySession.values()].reduce((sum, set) => sum + set.size, 0);

    const runningSessions = sessions.filter(item =>
      item.model.phase === 'waiting' || item.model.phase === 'streaming' || item.model.phase === 'compacting',
    ).length;

    let hookStatus: HudHookState = 'unconfigured';
    if (sessions.length) {
      if (sessions.some(item => item.hookStatus === 'failed')) hookStatus = 'failed';
      else if (sessions.some(item => item.hookStatus === 'passed')) hookStatus = 'passed';
      else if (sessions.some(item => item.hookStatus === 'skipped')) hookStatus = 'skipped';
      else if (sessions.some(item => item.hookStatus === 'idle')) hookStatus = 'idle';
    } else if (this.lastHook) {
      hookStatus = this.lastHook.status;
    }

    const latestSessionHook = sessions
      .map(item => item.lastHook)
      .filter((item): item is HudHookView => Boolean(item))
      .sort((a, b) => b.at - a.at)[0];
    const lastHook = latestSessionHook ?? (!sessions.length && this.lastHook ? toHookView(this.lastHook) : undefined);

    return {
      ...(activeSessionEntry ? {
        activeSession: {
          id: activeSessionEntry.id,
          ...(activeSessionEntry.projectName ? { projectName: activeSessionEntry.projectName } : {}),
          mode: activeSessionEntry.mode,
        },
      } : {}),
      sessions,
      sessionCount: sessions.length,
      runningSessions,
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
      hookStatus,
      ...(lastHook ? { lastHook } : {}),
      knowledge: {
        status: state.knowledgeStatus,
        memoryEnabled: state.memoryEnabled,
      },
      updatedAt: now,
    };
  }
}
