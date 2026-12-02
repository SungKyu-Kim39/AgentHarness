import { createHash } from 'node:crypto';
import { access, lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicJSON, type Redactor } from '../src/main/config';
import { OwnedCommand } from './owned-command';

const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_FAILURE_OUTPUT_CHARS = 4000;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

const hookEntrySchema = z.object({
  name: z.string().trim().min(1).max(80).refine(v => !/[\r\n\0]/.test(v), '훅 이름에 제어 문자를 사용할 수 없습니다.'),
  extensions: z.array(z.string().trim().regex(/^\.[a-zA-Z0-9_-]{1,15}$/)).min(1).max(32).optional(),
  command: z.string().trim().min(1).max(260).refine(v => !/[\r\n\0]/.test(v), '실행 명령에 제어 문자를 사용할 수 없습니다.'),
  args: z.array(z.string().max(1024).refine(v => !v.includes('\0'))).max(64).default([]),
  timeoutMs: z.number().int().min(1000).max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
}).strict();

const hooksFileSchema = z.object({
  schemaVersion: z.literal(1),
  postEdit: z.array(hookEntrySchema).max(16),
}).strict();

export type PostEditHookEntry = z.infer<typeof hookEntrySchema>;

export interface PostEditHookResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  exitCode?: number | null;
  durationMs?: number;
  output?: string;
  reason?: string;
}

export interface HookStatusSummary {
  session?: string;
  project: string;
  file: string;
  passed: number;
  failed: number;
  skipped: number;
  lastName?: string;
  status: 'passed' | 'failed' | 'skipped';
  at: number;
}

interface TrustStore {
  schemaVersion: 1;
  trusted: Record<string, { sha256: string; approvedAt: string }>;
}

function normalizeProjectKey(project: string) {
  return process.platform === 'win32' ? project.toLowerCase() : project;
}

function isWithinDirectory(base: string, target: string) {
  const rel = path.relative(base, target);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function hookEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'ComSpec',
    'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL', 'NODE_ENV',
    'PROGRAMFILES', 'ProgramFiles', 'ProgramFiles(x86)', 'PROGRAMDATA', 'ProgramData',
    'DOTNET_ROOT', 'CARGO_HOME', 'RUSTUP_HOME', 'GOPATH', 'GOROOT', 'JAVA_HOME',
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return {
    ...env,
    CI: 'true',
    DO_NOT_TRACK: '1',
    HF_HUB_OFFLINE: '1',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

async function resolveHookExecutable(project: string, command: string): Promise<string> {
  const hasSeparator = command.includes('/') || command.includes('\\');
  if (path.isAbsolute(command)) return command;
  if (hasSeparator) {
    const candidate = path.resolve(project, command);
    if (!isWithinDirectory(project, candidate)) {
      throw new Error('훅 실행 파일의 상대 경로는 프로젝트 폴더 내부여야 합니다.');
    }
    const resolved = await realpath(candidate).catch(() => candidate);
    if (!isWithinDirectory(project, resolved)) {
      throw new Error('훅 실행 파일이 프로젝트 경계를 벗어납니다.');
    }
    return resolved;
  }
  // Prefer project-local .venv executables when bare command names like pytest/ruff/python are used.
  const venvCandidates = process.platform === 'win32'
    ? [path.join(project, '.venv', 'Scripts', command.endsWith('.exe') ? command : `${command}.exe`)]
    : [path.join(project, '.venv', 'bin', command)];
  for (const candidate of venvCandidates) {
    try {
      await access(candidate);
      const resolved = await realpath(candidate);
      if (isWithinDirectory(project, resolved)) return resolved;
    } catch { /* fall back to PATH lookup */ }
  }
  return command;
}

function truncateFailureOutput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_FAILURE_OUTPUT_CHARS) return trimmed;
  return '...(앞부분 생략)...\n' + trimmed.slice(-MAX_FAILURE_OUTPUT_CHARS);
}

/**
 * Host-governed declarative post-edit verification hooks (.ned/hooks.json).
 * Project configuration never grants execution authority: first run or any SHA-256
 * change in .ned/hooks.json always requires explicit user approval regardless of permission mode.
 */
export class PostEditHooks {
  private readonly runner: OwnedCommand;
  private trusted?: Record<string, { sha256: string; approvedAt: string }>;
  private readonly deniedHashes = new Map<string, string>();
  private readonly pendingApprovals = new Map<string, Promise<boolean>>();
  private readonly activeControllers = new Map<string, Set<AbortController>>();
  private readonly activeTasks = new Map<string, Set<Promise<void>>>();
  private readonly configPresence = new Map<string, { present: boolean; checkedAt: number }>();
  private readonly presenceInFlight = new Set<string>();
  private trustQueue: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly root: string,
    resources: string,
    private readonly options: {
      approveExplicit: (message: string, detail: string, signal?: AbortSignal) => Promise<boolean>;
      redactor: Redactor;
      onHookResult?: (summary: HookStatusSummary) => void;
      onConfigPresenceChange?: () => void;
    },
  ) {
    this.runner = new OwnedCommand(resources);
  }

  hasConfiguredHooks(project: string): boolean {
    const key = normalizeProjectKey(project);
    const cached = this.configPresence.get(key);
    if (!cached || Date.now() - cached.checkedAt >= 5_000) {
      void this.refreshConfiguredHooks(project);
    }
    return cached?.present ?? false;
  }

  async refreshConfiguredHooks(project: string): Promise<boolean> {
    if (this.closed) return false;
    const key = normalizeProjectKey(project);
    if (this.presenceInFlight.has(key)) return this.configPresence.get(key)?.present ?? false;
    this.presenceInFlight.add(key);
    try {
      const nedDir = path.join(project, '.ned');
      const filePath = path.join(nedDir, 'hooks.json');
      let present = false;
      try {
        const dirStat = await lstat(nedDir);
        if (dirStat.isDirectory() && !dirStat.isSymbolicLink()) {
          const fileStat = await lstat(filePath);
          present = fileStat.isFile() && !fileStat.isSymbolicLink() && fileStat.size <= MAX_CONFIG_BYTES;
        }
      } catch {
        present = false;
      }
      const prev = this.configPresence.get(key)?.present;
      this.configPresence.set(key, { present, checkedAt: Date.now() });
      if (prev !== undefined && prev !== present) this.options.onConfigPresenceChange?.();
      else if (prev === undefined && present) this.options.onConfigPresenceChange?.();
      return present;
    } finally {
      this.presenceInFlight.delete(key);
    }
  }

  private trustFile() {
    return path.join(this.root, 'trusted-hooks.json');
  }

  private async loadTrustStore(): Promise<Record<string, { sha256: string; approvedAt: string }>> {
    if (this.trusted) return this.trusted;
    try {
      const bytes = await readFile(this.trustFile(), 'utf8');
      const parsed = JSON.parse(bytes) as Partial<TrustStore>;
      if (parsed?.schemaVersion === 1 && parsed.trusted && typeof parsed.trusted === 'object' && !Array.isArray(parsed.trusted)) {
        const clean: Record<string, { sha256: string; approvedAt: string }> = {};
        for (const [key, entry] of Object.entries(parsed.trusted)) {
          if (entry && typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/.test(entry.sha256) && typeof entry.approvedAt === 'string') {
            clean[key] = { sha256: entry.sha256, approvedAt: entry.approvedAt };
          }
        }
        this.trusted = clean;
        return clean;
      }
    } catch { /* missing or unreadable trust store starts empty */ }
    this.trusted = {};
    return this.trusted;
  }

  private async saveTrustedHash(projectKey: string, sha256: string) {
    const op = this.trustQueue.then(async () => {
      const store = await this.loadTrustStore();
      store[projectKey] = { sha256, approvedAt: new Date().toISOString() };
      await atomicJSON(this.trustFile(), { schemaVersion: 1, trusted: store });
    });
    this.trustQueue = op.catch(() => {});
    return op;
  }

  async revokeTrust() {
    const op = this.trustQueue.then(async () => {
      this.trusted = {};
      this.deniedHashes.clear();
      await atomicJSON(this.trustFile(), { schemaVersion: 1, trusted: {} });
    });
    this.trustQueue = op.catch(() => {});
    return op;
  }

  private async readConfig(project: string): Promise<{ sha256: string; hooks: PostEditHookEntry[] } | { invalid: string } | undefined> {
    const key = normalizeProjectKey(project);
    const nedDir = path.join(project, '.ned');
    const filePath = path.join(nedDir, 'hooks.json');
    let dirStat;
    try { dirStat = await lstat(nedDir); } catch { this.configPresence.set(key, { present: false, checkedAt: Date.now() }); return undefined; }
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) { this.configPresence.set(key, { present: false, checkedAt: Date.now() }); return undefined; }
    let fileStat;
    try { fileStat = await lstat(filePath); } catch { this.configPresence.set(key, { present: false, checkedAt: Date.now() }); return undefined; }
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
      this.configPresence.set(key, { present: false, checkedAt: Date.now() });
      return { invalid: '.ned/hooks.json은 심볼릭 링크가 아닌 일반 파일이어야 합니다.' };
    }
    if (fileStat.size > MAX_CONFIG_BYTES) {
      this.configPresence.set(key, { present: false, checkedAt: Date.now() });
      return { invalid: '.ned/hooks.json 크기가 64 KiB 제한을 초과했습니다.' };
    }
    this.configPresence.set(key, { present: true, checkedAt: Date.now() });
    const bytes = await readFile(filePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    try {
      const parsed = hooksFileSchema.parse(JSON.parse(bytes.toString('utf8')));
      return { sha256, hooks: parsed.postEdit };
    } catch (error) {
      return { invalid: `.ned/hooks.json 형식 오류: ${error instanceof Error ? error.message : '구문 오류'}` };
    }
  }

  async runForEdit(session: string, project: string, editedRelativePath: string, signal?: AbortSignal): Promise<PostEditHookResult[] | undefined> {
    if (this.closed || signal?.aborted) return undefined;
    const normalizedPath = editedRelativePath.replaceAll('\\', '/');
    if (normalizedPath.toLowerCase() === '.ned/hooks.json') {
      void this.refreshConfiguredHooks(project);
      return undefined;
    }

    const loaded = await this.readConfig(project);
    if (!loaded) return undefined;
    if ('invalid' in loaded) {
      const results: PostEditHookResult[] = [{ name: 'hooks.json', status: 'skipped', reason: loaded.invalid }];
      this.notify(session, project, normalizedPath, results);
      return results;
    }

    const ext = path.extname(normalizedPath).toLowerCase();
    const matching = loaded.hooks.filter(hook =>
      !hook.extensions || hook.extensions.some(allowed => allowed.toLowerCase() === ext),
    );
    if (!matching.length) return undefined;

    const projectKey = normalizeProjectKey(project);
    const store = await this.loadTrustStore();
    if (store[projectKey]?.sha256 !== loaded.sha256) {
      if (this.deniedHashes.get(projectKey) === loaded.sha256) {
        const results = matching.map(hook => ({
          name: hook.name,
          status: 'skipped' as const,
          reason: '이 세션에서 거부된 .ned/hooks.json 해시입니다.',
        }));
        this.notify(session, project, normalizedPath, results);
        return results;
      }

      const approvalKey = `${projectKey}:${loaded.sha256}`;
      let pending = this.pendingApprovals.get(approvalKey);
      if (!pending) {
        const hookSummary = loaded.hooks
          .map((hook, idx) => {
            const exts = hook.extensions ? hook.extensions.join(', ') : '*';
            const cmd = [hook.command, ...hook.args].join(' ');
            return `${idx + 1}. ${hook.name} (${exts}, ${Math.round(hook.timeoutMs / 1000)}초)\n   ${cmd}`;
          })
          .join('\n');
        const detail =
          `프로젝트: ${project}\n` +
          `설정 파일: .ned/hooks.json\n` +
          `SHA-256: ${loaded.sha256}\n\n` +
          `파일 수정 직후 아래 검증 명령을 자동 실행하도록 신뢰하시겠습니까?\n` +
          `(.ned/hooks.json 내용이 바뀌면 전체 권한 모드에서도 다시 명시적 승인을 요청합니다.)\n\n` +
          hookSummary;

        pending = (async () => {
          const ok = await this.options.approveExplicit('프로젝트 Post-Edit 자동 검증 훅 신뢰 승인', detail, signal);
          if (!ok || signal?.aborted || this.closed) {
            if (!signal?.aborted && !this.closed) this.deniedHashes.set(projectKey, loaded.sha256);
            return false;
          }
          this.deniedHashes.delete(projectKey);
          await this.saveTrustedHash(projectKey, loaded.sha256);
          return true;
        })().finally(() => {
          if (this.pendingApprovals.get(approvalKey) === pending) this.pendingApprovals.delete(approvalKey);
        });
        this.pendingApprovals.set(approvalKey, pending);
      }

      const approved = await pending;
      if (!approved || signal?.aborted || this.closed) {
        const results = matching.map(hook => ({
          name: hook.name,
          status: 'skipped' as const,
          reason: '사용자가 .ned/hooks.json 실행을 승인하지 않았습니다.',
        }));
        this.notify(session, project, normalizedPath, results);
        return results;
      }
    }

    const controller = new AbortController();
    let controllers = this.activeControllers.get(session);
    if (!controllers) { controllers = new Set(); this.activeControllers.set(session, controllers); }
    controllers.add(controller);

    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const results: PostEditHookResult[] = [];

    const work = (async () => {
      for (const hook of matching) {
        if (combined.aborted || this.closed) {
          results.push({ name: hook.name, status: 'skipped', reason: '작업이 중지되었습니다.' });
          break;
        }
        const startedAt = Date.now();
        try {
          const executable = await resolveHookExecutable(project, hook.command);
          const args = hook.args.map(arg => arg === '{file}' ? normalizedPath : arg);
          const runResult = await this.runner.run(
            { executable, args, cwd: project, env: hookEnvironment() },
            combined,
            hook.timeoutMs,
          );
          const durationMs = Date.now() - startedAt;
          if (runResult.cancelled) {
            const timedOut = !combined.aborted && !this.closed;
            results.push({
              name: hook.name,
              status: timedOut ? 'failed' : 'skipped',
              exitCode: runResult.exitCode,
              durationMs,
              ...(timedOut
                ? { output: this.options.redactor.text(truncateFailureOutput(`훅 실행 시간(${hook.timeoutMs}ms)을 초과했습니다.\n${runResult.output}`)) }
                : { reason: '작업이 중지되었습니다.' }),
            });
          } else if (runResult.exitCode === 0) {
            results.push({ name: hook.name, status: 'passed', exitCode: 0, durationMs });
          } else {
            results.push({
              name: hook.name,
              status: 'failed',
              exitCode: runResult.exitCode,
              durationMs,
              output: this.options.redactor.text(truncateFailureOutput(runResult.output || `종료 코드 ${runResult.exitCode}`)),
            });
          }
        } catch (error) {
          results.push({
            name: hook.name,
            status: 'failed',
            durationMs: Date.now() - startedAt,
            output: this.options.redactor.text(error instanceof Error ? error.message : '훅 실행 실패'),
          });
        }
      }
    })();

    let tasks = this.activeTasks.get(session);
    if (!tasks) { tasks = new Set(); this.activeTasks.set(session, tasks); }
    tasks.add(work);

    try {
      await work;
    } finally {
      controllers.delete(controller);
      if (!controllers.size) this.activeControllers.delete(session);
      tasks.delete(work);
      if (!tasks.size) this.activeTasks.delete(session);
    }

    this.notify(session, project, normalizedPath, results);
    return results;
  }

  private notify(session: string, project: string, file: string, results: PostEditHookResult[]) {
    if (!this.options.onHookResult || !results.length) return;
    const passed = results.filter(r => r.status === 'passed').length;
    const failed = results.filter(r => r.status === 'failed').length;
    const skipped = results.filter(r => r.status === 'skipped').length;
    this.options.onHookResult({
      session,
      project,
      file,
      passed,
      failed,
      skipped,
      lastName: results.at(-1)?.name,
      status: failed > 0 ? 'failed' : passed > 0 ? 'passed' : 'skipped',
      at: Date.now(),
    });
  }

  cancel(session: string) {
    for (const controller of this.activeControllers.get(session) ?? []) controller.abort();
  }

  async stopped(session: string) {
    await Promise.allSettled([...(this.activeTasks.get(session) ?? [])]);
  }

  async close() {
    this.closed = true;
    for (const controllers of this.activeControllers.values()) {
      for (const controller of controllers) controller.abort();
    }
    await Promise.allSettled([...this.activeTasks.values()].flatMap(set => [...set]));
    await this.runner.close();
    await this.trustQueue;
  }
}
