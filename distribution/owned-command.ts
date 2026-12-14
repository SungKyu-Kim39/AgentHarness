import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

export type CommandSpec = { executable: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };
export type CommandResult = { exitCode: number | null; output: string; stdout: string; outputTruncated: boolean; cancelled: boolean };
/** Internal process owner; never accepts executable/shell strings from the model. */
export class OwnedCommand {
  private abort = new AbortController();
  private active = new Set<Promise<CommandResult>>();
  private unconfirmed = new Set<ChildProcess>();
  get stoppingUnconfirmed() { return this.unconfirmed.size > 0; }
  constructor(private resources: string, private stopConfirmMs = 8000) {}
  run(spec: CommandSpec, signal?: AbortSignal, timeout: number | false = false, progress?: (output: string, truncated: boolean) => void, maxStdoutBytes = 160000) {
    if (this.unconfirmed.size > 0 || this.abort.signal.aborted) throw new Error('이전 명령 프로세스 종료가 확인되지 않았거나 Ned가 종료 중입니다.');
    const combined = signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal;
    const boundedStdout = Math.min(4 * 1024 * 1024, Math.max(160000, maxStdoutBytes));
    const task = this.execute(structuredClone(spec), combined, timeout, progress, boundedStdout); this.active.add(task);
    void task.finally(() => this.active.delete(task)).catch(() => {}); return task;
  }
  private async execute(spec: CommandSpec, signal: AbortSignal, timeout: number | false, progress?: (output: string, truncated: boolean) => void, maxStdoutBytes = 160000): Promise<CommandResult> {
    signal.throwIfAborted();
    const windows = process.platform === 'win32';
    const executable = windows ? path.join(this.resources, 'runtime/windows-x64/openviking/python/python.exe') : spec.executable;
    const args = windows ? ['-I', '-B', path.join(this.resources, 'ned/python-supervisor.py'), spec.executable, ...spec.args] : spec.args;
    const child = spawn(executable, args, { cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true, stdio: 'pipe', detached: !windows });
    child.stdin.on('error', () => {});
    // Always clear unconfirmed tracking if the OS finishes tearing down the child after the stop confirmation timeout.
    child.once('close', () => { this.unconfirmed.delete(child); });
    child.once('exit', () => {
      if (this.unconfirmed.delete(child)) {
        child.stdout.destroy();
        child.stderr.destroy();
      }
    });
    let output = '', stdout = '', outputTruncated = false, cancelled = false;
    let force: NodeJS.Timeout | undefined, confirm: NodeJS.Timeout | undefined, deadline: NodeJS.Timeout | undefined;
    let rejectStop: ((error: Error) => void) | undefined;
    const kill = () => {
      if (!child.pid) return;
      try { if (windows) child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch {}
    };
    const stop = () => {
      if (cancelled) return; cancelled = true;
      if (windows) child.stdin.end(); else kill();
      force = setTimeout(kill, 1500);
      confirm = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) this.unconfirmed.add(child);
        else {
          child.stdout.destroy();
          child.stderr.destroy();
        }
        rejectStop?.(new Error('명령의 자식 프로세스 종료를 확인하지 못했습니다. 새 실행을 차단합니다.'));
      }, this.stopConfirmMs);
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    const append = (bytes: string) => { output += bytes; if (output.length > maxStdoutBytes) { output = output.slice(-maxStdoutBytes); outputTruncated = true; } try { progress?.(output, outputTruncated); } catch { stop(); } };
    child.stdout.on('data', (bytes: string) => { stdout += bytes; if (stdout.length > maxStdoutBytes) { stdout = stdout.slice(-maxStdoutBytes); outputTruncated = true; } append(bytes); }); child.stderr.on('data', append);
    signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop();
    if (timeout !== false) deadline = setTimeout(stop, timeout);
    try {
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        rejectStop = reject;
        child.once('error', () => {
          if (child.pid && child.exitCode === null && child.signalCode === null) this.unconfirmed.add(child);
          reject(new Error('고정된 명령 실행기를 시작하지 못했습니다. 설치 경로와 실행 권한을 확인하세요.'));
        });
        child.once('close', resolve);
      });
      return { exitCode, output, stdout, outputTruncated, cancelled };
    } finally { signal.removeEventListener('abort', stop); clearTimeout(force); clearTimeout(confirm); clearTimeout(deadline); }
  }
  async close() {
    this.abort.abort(); await Promise.allSettled([...this.active]);
    if (this.unconfirmed.size > 0) throw new Error('명령 실행 종료를 확인하지 못했습니다.');
  }
}
