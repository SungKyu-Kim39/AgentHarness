import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { OwnedCommand, type CommandResult } from './owned-command';
import { terminalShell, type TerminalKind } from './ned/terminal';
import { sanitizeOrcaEnv, sanitizeOrcaPathEntries } from './ned/cli-policy';

export interface TerminalSessionEnv {
  orcaEnv?: Record<string, string>;
  orcaPathEntries?: string[];
}

// PowerShell may wait for end-of-input before it evaluates an encoded
// command. Keep the supervisor's control pipe open, but give the shell EOF.
// Run with a user's ordinary Windows environment, never the private engine credentials.
// Shared host ORCA_* vars are stripped so another session's identity never leaks;
// only the calling CLI/ACP session's own sanitized ORCA_* vars are overlaid.
export function terminalEnvironment(
  parent: NodeJS.ProcessEnv,
  sessionEnv?: TerminalSessionEnv,
): NodeJS.ProcessEnv {
  const omitted = new Set(Object.entries(parent).find(([name]) => name.toUpperCase() === 'NED_TERMINAL_ENV_EXCLUDE')?.[1]?.split(',').map(name => name.trim().toUpperCase()) ?? []);
  const knownNames: Record<string, string> = { PATH: 'Path', SYSTEMROOT: 'SystemRoot', COMSPEC: 'ComSpec', PSMODULEPATH: 'PSModulePath', PROGRAMFILES: 'ProgramFiles', PROGRAMW6432: 'ProgramW6432' };
  const result: NodeJS.ProcessEnv = Object.create(null);
  for (const [name, value] of Object.entries(parent)) {
    const key = name.toUpperCase();
    if (value === undefined || omitted.has(key) ||
        /^(?:NED_|OPENCODE_|ORCA_|ELECTRON_|NODE_OPTIONS$|NODE_PATH$|PYTHONPATH$|PYTHONHOME$|GIT_|AWS_|AZURE_|GOOGLE_APPLICATION_CREDENTIALS$|SSH_AUTH_SOCK$|GITHUB_PAT$|GH_PAT$)/.test(key) ||
        /(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTHORIZATION|AUTH_?KEY|PRIVATE_?KEY)/.test(key)) continue;
    result[knownNames[key] ?? key] = value;
  }
  const orcaEnv = sanitizeOrcaEnv(sessionEnv?.orcaEnv);
  if (orcaEnv) {
    for (const [key, value] of Object.entries(orcaEnv)) {
      if (!omitted.has(key.toUpperCase())) result[key] = value;
    }
  }
  const orcaPaths = sanitizeOrcaPathEntries(sessionEnv?.orcaPathEntries);
  if (orcaPaths?.length) {
    const existing = typeof result.Path === 'string' && result.Path.length ? result.Path.split(path.delimiter) : [];
    const seen = new Set(existing.map(entry => (process.platform === 'win32' ? entry.toLowerCase() : entry)));
    const added: string[] = [];
    for (const dir of orcaPaths) {
      const normalized = process.platform === 'win32' ? dir.toLowerCase() : dir;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        added.push(dir);
      }
    }
    if (added.length) {
      result.Path = [...added, ...existing].join(path.delimiter);
    }
  }
  return result;
}

const noninteractiveLaunch = 'import subprocess,sys; sys.exit(subprocess.call(sys.argv[1:], stdin=subprocess.DEVNULL))';
const maxRetainedJobs = 256;
const TERMINAL_OUTPUT_MAX_CHARS = 16000;
const TERMINAL_OUTPUT_HEAD_CHARS = 6000;

export function truncateTerminalOutput(
  output: string,
  truncated = false,
  capturedHead?: string,
  maxChars = TERMINAL_OUTPUT_MAX_CHARS,
  headChars = TERMINAL_OUTPUT_HEAD_CHARS,
): { output: string; outputTruncated: boolean } {
  const tailChars = Math.max(1000, maxChars - headChars);
  if (!truncated && output.length <= maxChars) {
    return { output, outputTruncated: false };
  }
  const head = (capturedHead && capturedHead.length > 0 ? capturedHead : output).slice(0, headChars);
  const tail = output.slice(-tailChars);
  const omittedNotice = truncated
    ? '\n\n... [중간 출력 생략 · 앞 ' + head.length + '자(초기 오류) + 뒤 ' + tail.length + '자(최종 결과) 보존] ...\n\n'
    : '\n\n... [중간 출력 ' + Math.max(0, output.length - head.length - tail.length) + '자 생략 · 앞 ' + head.length + '자 + 뒤 ' + tail.length + '자 보존] ...\n\n';
  return { output: head + omittedNotice + tail, outputTruncated: true };
}

type Job = {
  id: string;
  session: string;
  project: string;
  shell: TerminalKind;
  startedAt: number;
  controller: AbortController;
  task: Promise<void>;
  result?: CommandResult;
  error?: 'start-failed' | 'stop-unconfirmed' | 'stopped';
  output?: string;
  outputHead?: string;
  outputTruncated?: boolean;
};

export class TerminalJobs {
  private readonly jobs = new Map<string, Job>();
  private readonly commandsBySession = new Map<string, OwnedCommand>();
  private closing = false;
  constructor(private readonly data: string, private readonly resources: string) {}

  private ownerFor(session: string): OwnedCommand {
    let owner = this.commandsBySession.get(session);
    if (!owner) {
      owner = new OwnedCommand(this.resources);
      this.commandsBySession.set(session, owner);
    }
    return owner;
  }

  private evictFinishedJobs(currentSession: string) {
    if (this.jobs.size < maxRetainedJobs) return;
    // Evict finished jobs from other sessions first, then older finished jobs from the current session.
    for (const pass of [false, true]) {
      for (const [id, job] of this.jobs) {
        if (this.jobs.size < maxRetainedJobs) return;
        if ((job.session === currentSession) !== pass) continue;
        if (job.result || (job.error && job.error !== 'stop-unconfirmed')) this.jobs.delete(id);
      }
    }
  }

  private runningFor(session: string, project?: string): Job | undefined {
    for (const job of this.jobs.values()) {
      if (job.session === session && (!project || job.project === project) && !job.result && !job.error) {
        return job;
      }
    }
    return undefined;
  }

  private async waitForJob(job: Job, waitMs: number, signal?: AbortSignal) {
    if (!waitMs || job.result || job.error) return;
    let timer: NodeJS.Timeout | undefined, abort: (() => void) | undefined;
    try {
      signal?.throwIfAborted();
      await Promise.race([job.task, new Promise<void>(resolve => {
        timer = setTimeout(resolve, waitMs);
        abort = resolve;
        signal?.addEventListener('abort', abort, { once: true });
      })]);
      signal?.throwIfAborted();
    } finally {
      clearTimeout(timer);
      if (abort) signal?.removeEventListener('abort', abort);
    }
  }

  async start(
    session: string,
    project: string,
    shell: TerminalKind,
    command: string,
    requestSignal?: AbortSignal,
    authority?: AbortSignal,
    waitMs = 5000,
    sessionEnv?: TerminalSessionEnv,
  ) {
    if (process.platform !== 'win32') throw new Error('CMD와 Windows PowerShell은 Windows에서 사용할 수 있습니다.');
    if (this.closing) throw new Error('Ned가 종료 중입니다.');
    if (!/^[a-z]:[\\/]/i.test(project)) throw new Error('로컬 드라이브의 프로젝트에서 터미널 명령을 실행할 수 있습니다.');
    requestSignal?.throwIfAborted();
    const active = this.runningFor(session);
    if (active) {
      throw new Error(`현재 대화의 터미널 명령이 실행 중입니다 (id: ${active.id}, shell: ${active.shell}). terminal_status(id="${active.id}")로 결과를 확인하거나 stop_terminal(id="${active.id}")로 중지한 뒤 다시 실행하세요.`);
    }
    this.evictFinishedJobs(session);
    if (this.jobs.size >= maxRetainedJobs) throw new Error('동시에 실행할 수 있는 Ned 터미널 작업 수를 초과했습니다.');
    const id = randomUUID(), controller = new AbortController();
    const job: Job = { id, session, project, shell, startedAt: Date.now(), controller, task: Promise.resolve() };
    this.jobs.set(id, job);
    const signal = authority ? AbortSignal.any([authority, controller.signal]) : controller.signal;
    job.task = this.execute(job, command, signal, sessionEnv);
    if (waitMs > 0) {
      await this.waitForJob(job, Math.min(30000, Math.max(0, waitMs)), requestSignal);
    }
    return this.preview(job);
  }

  private async execute(job: Job, command: string, signal: AbortSignal, sessionEnv?: TerminalSessionEnv) {
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
    const shell = terminalShell(job.shell, systemRoot);
    const python = path.join(this.resources, 'runtime/windows-x64/openviking/python/python.exe');
    const env = terminalEnvironment(process.env, sessionEnv);
    env.SystemRoot = systemRoot;
    env.WINDIR = systemRoot;
    env.ComSpec = terminalShell('cmd', systemRoot).program;
    const owner = this.ownerFor(job.session);
    let batch: string | undefined;
    try {
      let args: string[];
      if (job.shell === 'powershell') {
        env.PSModulePath ??= [
          path.join(path.dirname(shell.program), 'Modules'),
          path.join(env.ProgramW6432 ?? env.ProgramFiles ?? path.join(path.parse(systemRoot).root, 'Program Files'), 'WindowsPowerShell', 'Modules'),
        ].join(path.delimiter);
        const script = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n$OutputEncoding = [Console]::OutputEncoding\n$PSDefaultParameterValues['*:Encoding'] = 'utf8'\n$global:LASTEXITCODE = 0\n& {\n" + command +
          "\n}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }; exit $LASTEXITCODE";
        args = [...shell.args, '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
      } else {
        const directory = path.join(this.data, 'terminal-jobs');
        await mkdir(directory, { recursive: true });
        batch = path.join(directory, job.id + '.cmd');
        await writeFile(batch, '@echo off\r\n@chcp 65001 >nul\r\n' + command.replace(/\r?\n/g, '\r\n') + '\r\n', { flag: 'wx', mode: 0o600 });
        env.NED_TERMINAL_BATCH = '"' + batch + '"';
        args = [...shell.args, '/Q', '/C', '%NED_TERMINAL_BATCH%'];
      }
      signal.throwIfAborted();
      job.result = await owner.run({ executable: python, args: ['-I', '-B', '-c', noninteractiveLaunch, shell.program, ...args], cwd: job.project, env }, signal, false, (output, truncated) => {
        if (!truncated && (job.outputHead?.length ?? 0) < TERMINAL_OUTPUT_HEAD_CHARS) {
          job.outputHead = output.slice(0, TERMINAL_OUTPUT_HEAD_CHARS);
        } else if (!job.outputHead && output.length > 0) {
          job.outputHead = output.slice(0, TERMINAL_OUTPUT_HEAD_CHARS);
        }
        const formatted = truncateTerminalOutput(output, truncated, job.outputHead, TERMINAL_OUTPUT_MAX_CHARS, TERMINAL_OUTPUT_HEAD_CHARS);
        job.output = formatted.output;
        job.outputTruncated = formatted.outputTruncated;
      });
    } catch {
      job.error = owner.stoppingUnconfirmed ? 'stop-unconfirmed' : signal.aborted ? 'stopped' : 'start-failed';
    } finally {
      if (batch) await rm(batch, { force: true }).catch(() => {});
    }
  }

  private owned(session: string, project: string, id: string) {
    const job = this.jobs.get(id);
    if (!job || job.session !== session || job.project !== project) {
      const active = this.runningFor(session, project);
      const hint = active
        ? ` 현재 실행 중인 작업 ID는 "${active.id}" 입니다.`
        : ' id를 생략하고 terminal_status를 호출하면 현재 대화의 작업 목록과 ID를 확인할 수 있습니다.';
      throw new Error('현재 대화·프로젝트의 터미널 작업만 제어할 수 있습니다.' + hint);
    }
    return job;
  }

  private preview(job: Job) {
    return { id: job.id, shell: job.shell, status: job.error ?? (job.result
      ? job.result.cancelled ? 'stopped' : 'finished'
      : job.controller.signal.aborted ? 'stopping' : 'running'),
    ...(job.result ? { exitCode: job.result.exitCode } : {}), output: job.output ?? '', outputTruncated: job.outputTruncated ?? false };
  }

  list(session: string, project: string) {
    const owned = [...this.jobs.values()]
      .filter(job => job.session === session && job.project === project)
      .sort((a, b) => {
        const aRunning = !a.result && !a.error ? 1 : 0;
        const bRunning = !b.result && !b.error ? 1 : 0;
        if (aRunning !== bRunning) return bRunning - aRunning;
        return b.startedAt - a.startedAt;
      })
      .slice(0, 20)
      .map(job => this.preview(job));
    return { jobs: owned };
  }

  async status(session: string, project: string, id: string | undefined, waitMs: number, signal?: AbortSignal) {
    if (!id) {
      const active = this.runningFor(session, project);
      if (active) {
        await this.waitForJob(active, waitMs, signal);
        return this.preview(active);
      }
      return this.list(session, project);
    }
    const job = this.owned(session, project, id);
    await this.waitForJob(job, waitMs, signal);
    return this.preview(job);
  }

  async stop(session: string, project: string, id?: string) {
    const job = id ? this.owned(session, project, id) : this.runningFor(session, project);
    if (!job) throw new Error('현재 대화·프로젝트에서 실행 중인 터미널 작업이 없습니다.');
    job.controller.abort();
    await job.task;
    return this.preview(job);
  }

  cancel(session: string) {
    for (const job of this.jobs.values()) if (job.session === session) job.controller.abort();
  }

  async stopped(session: string) {
    const jobs = [...this.jobs.values()].filter(job => job.session === session);
    await Promise.all(jobs.map(job => job.task));
    const owner = this.commandsBySession.get(session);
    if (owner?.stoppingUnconfirmed || jobs.some(job => job.error === 'stop-unconfirmed' && owner?.stoppingUnconfirmed)) {
      throw new Error('터미널 프로세스 종료를 확인하지 못했습니다.');
    }
  }

  async close() {
    this.closing = true;
    for (const job of this.jobs.values()) job.controller.abort();
    const closing = [...this.commandsBySession.values()].map(owner => owner.close());
    await Promise.all([...closing, ...[...this.jobs.values()].map(job => job.task)]);
  }
}
