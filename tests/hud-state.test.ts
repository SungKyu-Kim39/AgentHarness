import test from 'node:test';
import assert from 'node:assert/strict';
import { HudTracker } from '../distribution/ned/hud-state';

test('HudTracker computes context usage percentage, ignores subagent usage override, and clears high-water mark after compaction', () => {
  const hud = new HudTracker();
  let notifications = 0;
  const off = hud.subscribe(() => { notifications++; });

  hud.onSessionActivated('ses_main');
  hud.onModelActivity({
    requestId: 'req-1',
    model: 'GLM-5.3-Max',
    sessionId: 'ses_main',
    compacting: false,
    phase: 'waiting',
    startedAt: 1000,
    elapsedMs: 0,
    contextLimit: 100000,
  });

  const waiting = hud.snapshot({
    activeSessionId: 'ses_main',
    activeProject: '/workspace/demo-app',
    activeMode: 'build',
    permissionMode: 'full',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 1, queued: 2, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: 4500,
  });
  assert.equal(waiting.activeSession?.projectName, 'demo-app');
  assert.equal(waiting.activeSession?.mode, 'build');
  assert.equal(waiting.permissionMode, 'full');
  assert.equal(waiting.model.phase, 'waiting');
  assert.equal(waiting.model.elapsedMs, 3500);
  assert.equal(waiting.subagents.running, 1);
  assert.equal(waiting.subagents.queued, 2);

  hud.onModelActivity({
    requestId: 'req-1',
    model: 'GLM-5.3-Max',
    sessionId: 'ses_main',
    compacting: false,
    phase: 'completed',
    startedAt: 1000,
    elapsedMs: 5000,
    promptTokens: 42500,
    completionTokens: 500,
    totalTokens: 43000,
    contextLimit: 100000,
  });

  // Subagent request must not overwrite parent session context percentage
  hud.onModelActivity({
    requestId: 'req-sub',
    model: 'Qwen3.8-Flash-Next',
    sessionId: 'ses_child',
    parentSessionId: 'ses_main',
    compacting: false,
    phase: 'completed',
    startedAt: 6000,
    elapsedMs: 400,
    promptTokens: 2000,
    contextLimit: 65536,
  });

  hud.onFileEdited('ses_main', 'src/a.ts');
  hud.onFileEdited('ses_main', 'src/a.ts');
  hud.onFileEdited('ses_main', 'src/b.ts');
  hud.onHookResult({
    project: '/workspace/demo-app',
    file: 'src/b.ts',
    passed: 0,
    failed: 1,
    skipped: 0,
    lastName: 'typecheck',
    status: 'failed',
    at: 7000,
  });

  const afterTurn = hud.snapshot({
    activeSessionId: 'ses_main',
    activeProject: '/workspace/demo-app',
    activeMode: 'rea',
    permissionMode: 'edits',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 0, queued: 0, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: 7500,
  });
  assert.equal(afterTurn.model.phase, 'idle');
  assert.equal(afterTurn.model.promptTokens, 42500);
  assert.equal(afterTurn.model.contextPercent, 42.5);
  assert.equal(afterTurn.editedFiles, 2);
  assert.equal(afterTurn.lastHook?.status, 'failed');
  assert.equal(afterTurn.lastHook?.name, 'typecheck');

  // Disconnecting a second session still resolves the remaining active session cleanly
  hud.onSessionActivated('ses_other');
  hud.onFileEdited('ses_other', 'src/c.ts');
  hud.onSessionDisconnected('ses_other');
  const fallbackToMain = hud.snapshot({
    activeSessionId: 'ses_main',
    activeProject: '/workspace/demo-app',
    activeMode: 'plan',
    permissionMode: 'ask',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 0, queued: 0, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: 7800,
  });
  assert.equal(fallbackToMain.activeSession?.id, 'ses_main');
  assert.equal(fallbackToMain.editedFiles, 2);
  assert.equal(fallbackToMain.model.promptTokens, 42500);

  // Compaction completion clears stale pre-compaction context usage
  hud.onModelActivity({
    requestId: 'req-cmp',
    model: 'Qwen3.8-Flash-Next',
    sessionId: 'ses_main',
    compacting: true,
    phase: 'completed',
    startedAt: 8000,
    elapsedMs: 1200,
    promptTokens: 43000,
    contextLimit: 100000,
  });
  const afterCompact = hud.snapshot({
    activeSessionId: 'ses_main',
    activeProject: '/workspace/demo-app',
    activeMode: 'build',
    permissionMode: 'edits',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 0, queued: 0, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: 9500,
  });
  assert.equal(afterCompact.model.promptTokens, undefined);
  assert.equal(afterCompact.model.contextPercent, undefined);
  assert.ok(notifications > 0);
  off();
});

test('HudTracker tracks three concurrent project sessions independently without pinning edits or context to the last-opened session', () => {
  const hud = new HudTracker();

  hud.onSessionActivated('ses_a');
  hud.onSessionActivated('ses_b');
  hud.onSessionActivated('ses_c'); // Opened last, stays idle with 0 edits

  hud.onModelActivity({
    requestId: 'req-a',
    model: 'GLM-5.3-Max',
    sessionId: 'ses_a',
    compacting: false,
    phase: 'streaming',
    startedAt: 1000,
    elapsedMs: 0,
    contextLimit: 100000,
  });
  hud.onModelActivity({
    requestId: 'req-b',
    model: 'Qwen3.8-Flash-Next',
    sessionId: 'ses_b',
    compacting: false,
    phase: 'waiting',
    startedAt: 2000,
    elapsedMs: 0,
    contextLimit: 64000,
  });

  hud.onFileEdited('ses_a', 'src/a1.ts');
  hud.onFileEdited('ses_a', 'src/a2.ts');
  hud.onFileEdited('ses_b', 'app.py');

  hud.onHookResult({
    session: 'ses_a',
    project: '/work/proj-a',
    file: 'src/a2.ts',
    passed: 1,
    failed: 0,
    skipped: 0,
    lastName: 'typecheck',
    status: 'passed',
    at: 3000,
  });

  const snap = hud.snapshot({
    sessions: [
      { id: 'ses_a', project: '/work/proj-a', mode: 'build', hooksConfigured: true, subagents: { running: 0, queued: 0, unconfirmed: 0 } },
      { id: 'ses_b', project: '/work/proj-b', mode: 'plan', hooksConfigured: true, subagents: { running: 1, queued: 1, unconfirmed: 0 } },
      { id: 'ses_c', project: '/work/proj-c', mode: 'rea', hooksConfigured: false, subagents: { running: 0, queued: 0, unconfirmed: 0 } },
    ],
    permissionMode: 'full',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 1, queued: 1, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: 5000,
  });

  assert.equal(snap.sessionCount, 3);
  assert.equal(snap.runningSessions, 2);
  assert.equal(snap.model.activeRequests, 2);
  assert.equal(snap.editedFiles, 3);
  assert.equal(snap.hookStatus, 'passed');
  assert.equal(snap.sessions.length, 3);

  assert.equal(snap.sessions[0].projectName, 'proj-a');
  assert.equal(snap.sessions[0].model.phase, 'streaming');
  assert.equal(snap.sessions[0].model.elapsedMs, 4000);
  assert.equal(snap.sessions[0].editedFiles, 2);
  assert.equal(snap.sessions[0].hookStatus, 'passed');

  assert.equal(snap.sessions[1].projectName, 'proj-b');
  assert.equal(snap.sessions[1].model.phase, 'waiting');
  assert.equal(snap.sessions[1].model.elapsedMs, 3000);
  assert.equal(snap.sessions[1].editedFiles, 1);
  assert.equal(snap.sessions[1].hookStatus, 'idle');
  assert.equal(snap.sessions[1].subagents.running, 1);
  assert.equal(snap.sessions[1].subagents.queued, 1);

  assert.equal(snap.sessions[2].projectName, 'proj-c');
  assert.equal(snap.sessions[2].model.phase, 'idle');
  assert.equal(snap.sessions[2].editedFiles, 0);
  assert.equal(snap.sessions[2].hookStatus, 'unconfigured');

  // Error on ses_b isolates to ses_b without turning ses_a or ses_c into error state
  hud.onModelActivity({
    requestId: 'req-b',
    model: 'Qwen3.8-Flash-Next',
    sessionId: 'ses_b',
    compacting: false,
    phase: 'failed',
    startedAt: 2000,
    elapsedMs: 4000,
  });
  const afterError = hud.snapshot({
    sessions: [
      { id: 'ses_a', project: '/work/proj-a', mode: 'build', hooksConfigured: true },
      { id: 'ses_b', project: '/work/proj-b', mode: 'plan', hooksConfigured: true },
      { id: 'ses_c', project: '/work/proj-c', mode: 'rea', hooksConfigured: false },
    ],
    permissionMode: 'full',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 0, queued: 0, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: Date.now() + 1000,
  });
  assert.equal(afterError.sessions[0].model.phase, 'streaming');
  assert.equal(afterError.sessions[1].model.phase, 'error');
  assert.equal(afterError.sessions[2].model.phase, 'idle');

  // Session-scoped hook status on ses_a does not leak onto another session in the same project
  const sameProject = hud.snapshot({
    sessions: [
      { id: 'ses_a', project: '/work/proj-a', mode: 'build', hooksConfigured: true },
      { id: 'ses_a2', project: '/work/proj-a', mode: 'build', hooksConfigured: true },
    ],
    permissionMode: 'full',
    defaultModelName: 'GLM-5.3-Max',
    subagents: { running: 0, queued: 0, unconfirmed: 0 },
    knowledgeStatus: 'ready',
    memoryEnabled: true,
    now: Date.now() + 1000,
  });
  assert.equal(sameProject.sessions[0].hookStatus, 'passed');
  assert.equal(sameProject.sessions[1].hookStatus, 'idle');
});
