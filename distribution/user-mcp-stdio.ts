import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import manifest from '../package.json' with { type: 'json' };
import { remoteToolSchema, type RemoteTool } from './user-mcp-http';

const maxStdoutBytes = 8 * 1024 * 1024;
const maxBufferBytes = 4 * 1024 * 1024;
const maxRequestBytes = 2 * 1024 * 1024;
const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const mcpLocalSchema = z.object({
  command: z.string().trim().min(1).max(1024).refine(
    value => !/[\r\n\0]/.test(value),
    '실행 명령에 제어 문자를 사용할 수 없습니다.',
  ),
  args: z.array(
    z.string().max(4096).refine(value => !value.includes('\0'), '인자에 널 문자를 사용할 수 없습니다.'),
  ).max(64).default([]),
  cwd: z.string().trim().min(1).max(1024).refine(
    value => !/[\r\n\0]/.test(value) && path.isAbsolute(value),
    '작업 폴더는 절대 경로로 입력하세요.',
  ).optional(),
  env: z.record(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, '환경 변수 이름은 영문·숫자·밑줄만 사용할 수 있습니다.'),
    z.string().max(4096).refine(value => !value.includes('\0'), '환경 변수 값에 널 문자를 사용할 수 없습니다.'),
  ).refine(entries => Object.keys(entries).length <= 32, '환경 변수는 최대 32개까지 지정할 수 있습니다.').optional(),
}).strict();

export type McpLocal = z.infer<typeof mcpLocalSchema>;

export interface UserMcpStdioOptions {
  resources?: string;
  defaultCwd?: string;
  blockedRoots?: string[];
}

function isWithinPath(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function buildLocalEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'ComSpec',
    'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'LANG', 'LC_ALL', 'NODE_ENV',
    'PROGRAMFILES', 'ProgramFiles', 'ProgramFiles(x86)', 'PROGRAMDATA', 'ProgramData',
    'DOTNET_ROOT', 'CARGO_HOME', 'RUSTUP_HOME', 'GOPATH', 'GOROOT', 'JAVA_HOME',
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.PYTHONUTF8 = '1';
  env.PYTHONIOENCODING = 'utf-8';
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') continue;
      env[key] = value;
    }
  }
  return env;
}

class RejectedLocalMcpRequest extends Error {
  constructor() { super('로컬 MCP 서버가 요청을 거절했습니다.'); }
}

/** Per-invocation stdio JSON-RPC 2.0 client for a user-registered local MCP server. */
export class UserMcpStdio {
  private readonly config: McpLocal;
  private child?: ChildProcessWithoutNullStreams;
  private exited?: Promise<void>;
  private started = false;
  private initialized = false;
  private closing?: Promise<void>;
  private closed = false;
  private sequence = 0;
  private buffer = '';
  private totalBytes = 0;
  private readonly decoder = new StringDecoder('utf8');
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; cleanup(): void }>();

  constructor(local: McpLocal, private readonly options: UserMcpStdioOptions = {}) {
    this.config = mcpLocalSchema.parse(local);
  }

  private rejectAll(message: string) {
    for (const item of this.pending.values()) {
      item.cleanup();
      item.reject(Error(message));
    }
    this.pending.clear();
  }

  private async resolveWorkingDirectory(): Promise<string> {
    const candidate = this.config.cwd ?? this.options.defaultCwd ?? os.tmpdir();
    let canonical: string;
    try {
      canonical = await realpath(candidate);
      if (!(await stat(canonical)).isDirectory()) throw Error();
    } catch {
      throw Error('로컬 MCP 작업 폴더를 찾을 수 없습니다. 경로를 확인하세요.');
    }
    for (const blocked of this.options.blockedRoots ?? []) {
      const canonicalBlocked = await realpath(blocked).catch(() => path.resolve(blocked));
      if (isWithinPath(canonicalBlocked, canonical)) {
        throw Error('Ned 내부 데이터 폴더는 로컬 MCP 작업 폴더로 사용할 수 없습니다.');
      }
    }
    return canonical;
  }

  private async launchSpec(): Promise<{ executable: string; args: string[] }> {
    if (process.platform === 'win32' && this.options.resources) {
      const python = path.join(this.options.resources, 'runtime/windows-x64/openviking/python/python.exe');
      const supervisor = path.join(this.options.resources, 'ned/python-supervisor.py');
      const hasSupervisor = await Promise.all([access(python), access(supervisor)]).then(() => true, () => false);
      if (hasSupervisor) {
        return { executable: python, args: ['-I', '-B', supervisor, this.config.command, ...this.config.args] };
      }
    }
    return { executable: this.config.command, args: [...this.config.args] };
  }

  private async ensureStarted(signal: AbortSignal): Promise<void> {
    if (this.started) return;
    if (this.closed) throw Error('이미 종료된 로컬 MCP 연결입니다.');
    signal.throwIfAborted();
    const cwd = await this.resolveWorkingDirectory();
    const spec = await this.launchSpec();
    signal.throwIfAborted();
    this.started = true;
    const windows = process.platform === 'win32';
    const child = spawn(spec.executable, spec.args, {
      cwd,
      env: buildLocalEnv(this.config.env),
      shell: false,
      windowsHide: true,
      stdio: 'pipe',
      detached: !windows,
    });
    this.child = child;
    child.stdin.on('error', () => this.rejectAll('로컬 MCP 서버에 요청을 전달하지 못했습니다.'));
    // Always drain stderr so chatty local MCP servers cannot deadlock on a full pipe buffer.
    child.stderr.on('data', () => {});
    this.exited = new Promise<void>(resolve => {
      child.once('exit', () => {
        this.rejectAll('로컬 MCP 프로세스가 예기치 않게 종료되었습니다.');
        resolve();
      });
      child.once('error', () => {
        this.rejectAll('로컬 MCP 명령을 시작하지 못했습니다. 실행 파일 경로와 인자를 확인하세요.');
        resolve();
      });
    });
    child.stdout.on('data', (chunk: Buffer) => {
      this.totalBytes += chunk.byteLength;
      this.buffer += this.decoder.write(chunk);
      if (this.totalBytes > maxStdoutBytes || Buffer.byteLength(this.buffer) > maxBufferBytes) {
        this.rejectAll('로컬 MCP 응답 크기 제한을 초과했습니다.');
        void this.close().catch(() => {});
        return;
      }
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        let doc: any;
        try { doc = JSON.parse(line); } catch { continue; }
        if (!doc || doc.jsonrpc !== '2.0') continue;
        if (doc.method !== undefined && doc.id !== undefined) {
          // Refuse server-initiated sampling, elicitation, or host execution requests.
          try {
            child.stdin.write(JSON.stringify({
              jsonrpc: '2.0',
              id: doc.id,
              error: { code: -32601, message: 'Ned does not provide sampling, elicitation or host execution to user MCP servers' },
            }) + '\n');
          } catch { /* ignore closing pipe */ }
          continue;
        }
        if (doc.id === undefined) continue;
        const pending = this.pending.get(doc.id);
        if (!pending) continue;
        this.pending.delete(doc.id);
        pending.cleanup();
        if (doc.error) pending.reject(new RejectedLocalMcpRequest());
        else if (!Object.hasOwn(doc, 'result')) pending.reject(Error('로컬 MCP 응답 형식이 올바르지 않습니다.'));
        else pending.resolve(doc.result);
      }
    });
  }

  private send(method: string, params: unknown, signal: AbortSignal, timeoutMs: number): Promise<unknown> {
    if (!this.child || this.closed || this.child.exitCode !== null || this.child.signalCode !== null) {
      return Promise.reject(Error('로컬 MCP 프로세스가 실행 중이 아닙니다.'));
    }
    signal.throwIfAborted();
    const id = ++this.sequence;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    if (Buffer.byteLength(payload) > maxRequestBytes) {
      return Promise.reject(Error('로컬 MCP 요청 크기 제한을 초과했습니다.'));
    }
    return new Promise((resolve, reject) => {
      const abort = (reason: string) => {
        if (!this.pending.delete(id)) return;
        cleanup();
        void this.close().catch(() => {});
        reject(Error(reason));
      };
      const onSignal = () => abort('로컬 MCP 요청이 중단되었습니다.');
      const timer = setTimeout(() => abort(method === 'tools/call'
        ? '로컬 MCP 도구 실행 시간이 초과되었습니다. 대상에서 실행 결과를 확인한 뒤 다시 요청하세요.'
        : '로컬 MCP 서버 응답 시간이 초과되었습니다.'), timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onSignal);
      };
      this.pending.set(id, { resolve, reject, cleanup });
      signal.addEventListener('abort', onSignal, { once: true });
      this.child!.stdin.write(payload, error => {
        if (error && this.pending.delete(id)) {
          cleanup();
          reject(Error('로컬 MCP 서버에 요청을 전달하지 못했습니다.'));
        }
      });
    });
  }

  private async ensureInitialized(signal: AbortSignal): Promise<void> {
    await this.ensureStarted(signal);
    if (this.initialized) return;
    const hello = z.object({ protocolVersion: z.string(), capabilities: z.object({ tools: z.object({}).passthrough() }) })
      .safeParse(await this.send('initialize', {
        protocolVersion: protocolVersions[0],
        capabilities: {},
        clientInfo: { name: 'Ned', version: manifest.version },
      }, signal, 20000));
    if (!hello.success || !protocolVersions.includes(hello.data.protocolVersion)) {
      throw Error('지원하는 stdio MCP 서버인지 확인하세요.');
    }
    if (!this.child || this.closed || this.child.exitCode !== null) {
      throw Error('로컬 MCP 초기화 중 프로세스가 종료되었습니다.');
    }
    this.child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}\n');
    this.initialized = true;
  }

  async list(signal: AbortSignal): Promise<RemoteTool[]> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(25000)]);
    await this.ensureInitialized(combined);
    const all: RemoteTool[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 8; page++) {
      const next = z.object({ tools: z.array(remoteToolSchema).max(128), nextCursor: z.string().min(1).max(1024).optional() })
        .safeParse(await this.send('tools/list', cursor ? { cursor } : {}, combined, 20000));
      if (!next.success || all.length + next.data.tools.length > 128) {
        throw Error('로컬 MCP 도구 목록의 형식 또는 크기가 올바르지 않습니다.');
      }
      all.push(...next.data.tools);
      cursor = next.data.nextCursor;
      if (!cursor) {
        if (new Set(all.map(tool => tool.name)).size !== all.length) {
          throw Error('서버에 이름이 같은 MCP 도구가 있습니다.');
        }
        return all;
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
    }
    throw Error('로컬 MCP 도구 목록을 끝까지 확인하지 못했습니다.');
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
    await this.ensureInitialized(combined);
    this.totalBytes = 0;
    try {
      return await this.send('tools/call', { name, arguments: args }, combined, 120000);
    } catch (error) {
      if (error instanceof RejectedLocalMcpRequest) throw error;
      throw Error('로컬 MCP 요청의 실행 결과를 확인할 수 없습니다. 대상에서 결과를 확인한 뒤 다시 요청하세요.');
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = this.stop();
    return this.closing;
  }

  private async stop(): Promise<void> {
    this.closed = true;
    this.rejectAll('로컬 MCP 연결을 종료했습니다.');
    const child = this.child;
    if (!child) return;
    try { child.stdin.end(); } catch { /* ignore */ }
    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch { /* process may already be gone */ }
    };
    const force = setTimeout(kill, 1000);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.exited ?? Promise.resolve(),
        new Promise<void>(resolve => { timeout = setTimeout(() => { kill(); resolve(); }, 5000); }),
      ]);
    } finally {
      clearTimeout(force);
      clearTimeout(timeout);
    }
  }
}
