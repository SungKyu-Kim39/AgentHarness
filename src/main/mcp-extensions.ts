import path from 'node:path';
import { mkdir, mkdtemp, lstat, readFile, writeFile, readdir, rm, open, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ProjectFiles } from './files';
import { atomicJSON } from './config';
import { PrivateMcpClient, type McpToolResult } from './mcp-client';
import { GitTools } from '../../distribution/git-tools';
import { BrowserProxy } from './browser-proxy';
import runtimeLock from '../../mcp-runtime-lock.json';
import { matchesPinnedRuntimeManifest } from './runtime-pins';

const MCP_STDERR_MARKERS = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'Cannot find module', 'SyntaxError', 'ReferenceError', 'TypeError', 'EACCES', 'EPERM', 'ENOENT', 'EINVAL', 'Access is denied', 'Permission denied', 'Target closed', 'Sandbox', 'No usable sandbox'] as const;
function extractMcpDiagnosticMarkers(stderr: string): string[] {
  const lower = stderr.toLowerCase();
  return MCP_STDERR_MARKERS.filter(marker => lower.includes(marker.toLowerCase()));
}
export interface ExtensionTool { name: string; description: string; inputSchema: Record<string, unknown> }
const str = { type: 'string' };
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
export const extensionTools: ExtensionTool[] = [
  { name: 'semantic_symbols', description: 'Actual read-only Serena + pinned clangd C/C++ overview, definition or references, in a controlled project snapshot. Reports compile/SDK limitations. On failure explicitly label text-search fallback.', inputSchema: obj({ operation: { type: 'string', enum: ['overview', 'definition', 'references'] }, path: str, symbol: str }, ['operation', 'path']) },
  { name: 'git_inspect', description: 'Read-only bundled Git status, diff, log or show with bounded records and optional literal project paths. Status filters: M, A, D, U, ? and others.', inputSchema: obj({ operation: { type: 'string', enum: ['status', 'diff', 'staged', 'log', 'show'] }, revision: str, paths: { type: 'array', items: str, maxItems: 32 }, statuses: { type: 'array', items: str, maxItems: 8 }, limit: { type: 'integer', minimum: 1, maximum: 500 } }, ['operation']) },
  { name: 'data_query', description: 'Actual DuckDB Local MCP: one SELECT over copied CSV/TSV/Parquet inputs (views input_0, input_1, ...) or one local .duckdb database. No HTTP, extensions, external files, SQL settings or writes. Up to 200 rows.', inputSchema: obj({ paths: { type: 'array', items: str, minItems: 1, maxItems: 8 }, sql: str }, ['paths', 'sql']) },
  { name: 'browser_check', description: 'Actual Playwright MCP checks one local HTTP development page after native approval. Returns accessibility snapshot and console errors; optional screenshot. Isolated browser, one origin, GET/HEAD only; no clicks, JavaScript tools, uploads, internet or personal profiles.', inputSchema: obj({ url: str, screenshot: { type: 'boolean' } }, ['url']) },
];
const relative = z.string().min(1).max(4096);
export interface ExtensionPaths { python: (service: string) => string; site: (service: string) => string; git: string; clangd: string; browser: string; node: string; pythonWorker: string; nodeWorker: string; supervisor: string; testNoSandbox?: boolean }
const SERENA_TOOLS = ['get_symbols_overview', 'find_symbol', 'find_referencing_symbols'] as const;
const SERENA_IDLE_TTL_MS = 5 * 60 * 1000;
const SERENA_MAX_CACHED_PROJECTS = 2;

interface SerenaCacheEntry {
  key: string;
  project: string;
  work: string;
  source: string;
  client: PrivateMcpClient;
  workerStderr: string;
  queue: Promise<unknown>;
  dirtyPaths: Set<string>;
  needsFullRefresh: boolean;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
}

export class McpExtensions {
  verifyRuntime() { return this.verify(); }
  private clients = new Set<PrivateMcpClient>();
  private serenaCache = new Map<string, SerenaCacheEntry>();
  private stopping = new Set<Promise<void>>();
  private stopped = false; private uncertain = false;
  private verified?: Promise<void>;
  private git?: GitTools;
  constructor(readonly root: string, readonly resources: string, readonly options: { approve(message: string, detail: string, signal?: AbortSignal): Promise<boolean>; reservedPorts?(): number[]; paths?: ExtensionPaths; diagnostic?(text: string): void }) {}
  private projectKey(project: string) {
    return process.platform === 'win32' ? project.toLowerCase() : project;
  }
  notifyProjectEdited(project: string, relativePath?: string) {
    const entry = this.serenaCache.get(this.projectKey(project));
    if (!entry) return;
    if (!relativePath || /(?:^|\/)(?:compile_commands\.json|cmakelists\.txt|[^/]+\.(?:vcxproj|sln|props|targets))$/i.test(relativePath)) {
      entry.needsFullRefresh = true;
      entry.dirtyPaths.clear();
      return;
    }
    entry.dirtyPaths.add(relativePath.replaceAll('\\', '/'));
  }
  private async evictSerenaEntry(entry: SerenaCacheEntry) {
    clearTimeout(entry.idleTimer);
    if (this.serenaCache.get(entry.key) === entry) this.serenaCache.delete(entry.key);
    if (entry.closing) return entry.closing;
    const stop = (async () => {
      try {
        await entry.client.close();
      } catch (error) {
        this.uncertain = true;
        throw error;
      } finally {
        this.clients.delete(entry.client);
        if (!this.uncertain) await rm(entry.work, { recursive: true, force: true }).catch(() => {});
      }
    })();
    entry.closing = stop;
    this.stopping.add(stop);
    try { await stop; } finally { this.stopping.delete(stop); }
  }
  private async syncSerenaDirtyPaths(entry: SerenaCacheEntry) {
    if (!entry.dirtyPaths.size) return;
    const files = new ProjectFiles(entry.project);
    const budget = { bytes: 0 };
    const paths = [...entry.dirtyPaths];
    entry.dirtyPaths.clear();
    for (const rel of paths) {
      if (rel.split('/').some(p => ['.serena', '.clangd', '.cache', '.vscode', '.idea'].includes(p.toLowerCase())) || /(^|\/)(opencode\.jsonc?|\.mcp\.json|compile_flags\.txt)$/i.test(rel)) continue;
      const target = path.join(entry.source, rel);
      try {
        const original = await files.resolve(rel);
        const stat = await lstat(original);
        if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
          await this.copy(original, target, budget, 2 * 1024 * 1024);
        } else {
          await rm(target, { force: true }).catch(() => {});
        }
      } catch {
        await rm(target, { force: true }).catch(() => {});
      }
    }
  }
  private paths(): ExtensionPaths {
    if (this.options.paths) return this.options.paths;
    const base = path.join(this.resources, 'runtime/windows-x64/mcp');
    return { python: () => path.join(base, 'python/python.exe'), site: service => path.join(base, 'site', service), git: path.join(base, 'git/cmd/git.exe'), clangd: path.join(base, 'clangd/clangd_23.1.0/bin/clangd.exe'), browser: path.join(base, 'browser/chrome-win64/chrome.exe'), node: path.join(base, 'node'), pythonWorker: path.join(base, 'mcp-python-worker.py'), nodeWorker: path.join(base, 'mcp-node-worker.cjs'), supervisor: path.join(this.resources, 'runtime/windows-x64/openviking/sidecar-supervisor.py') };
  }
  private verify() {
    if (this.options.paths) return Promise.resolve(); // Build-PC integration fixture only.
    return this.verified ??= (async () => {
      const base = path.join(this.resources, 'runtime/windows-x64/mcp');
      const bytes = await readFile(path.join(base, 'manifest.json'));
      if (!matchesPinnedRuntimeManifest('mcp', createHash('sha256').update(bytes).digest('hex'), runtimeLock.manifestSha256)) throw new Error('MCP 번들 manifest가 고정된 빌드와 다릅니다.');
      const manifest = JSON.parse(bytes.toString());
      if (!manifest.complete) throw new Error('MCP 런타임 번들이 완성되지 않았습니다.');
      const expected = new Set<string>(['manifest.json', ...manifest.files.map((f: { path: string }) => f.path)]);
      const visit = async (folder = '') => {
        for (const entry of await readdir(path.join(base, folder), { withFileTypes: true })) {
          const relative = folder ? folder + '/' + entry.name : entry.name;
          if (entry.isSymbolicLink()) throw new Error('MCP 런타임 링크는 허용하지 않습니다.');
          if (entry.isDirectory()) await visit(relative);
          else if (!entry.isFile() || !expected.has(relative)) throw new Error('고정 manifest에 없는 MCP 런타임 파일입니다.');
        }
      };
      await visit();
      for (const item of manifest.files) {
        if (typeof item.path !== 'string' || item.path.includes('\\') || item.path.split('/').some((p: string) => !p || p === '..' || p === '.') || path.isAbsolute(item.path)) throw new Error('MCP manifest 경로 오류');
        const file = path.join(base, item.path); const stat = await lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink() || createHash('sha256').update(await readFile(file)).digest('hex') !== item.sha256) throw new Error('MCP 런타임 무결성 검사 실패');
      }
    })();
  }
  private async copy(source: string, target: string, budget: { bytes: number }, max = 64 * 1024 * 1024) {
    if (!(await lstat(source)).isFile()) throw new Error('MCP 입력은 일반 파일이어야 합니다.');
    const file = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > max || budget.bytes + stat.size > 256 * 1024 * 1024) throw new Error('MCP 복사 입력 크기 제한을 초과했습니다.');
      const limit = Math.min(max, 256 * 1024 * 1024 - budget.bytes); const chunks: Buffer[] = []; let bytes = 0;
      while (true) {
        const chunk = Buffer.alloc(Math.min(64 * 1024, limit - bytes + 1));
        const result = await file.read(chunk); if (!result.bytesRead) break;
        bytes += result.bytesRead; if (bytes > limit) throw new Error('MCP 복사 도중 입력 크기 제한을 초과했습니다.');
        chunks.push(chunk.subarray(0, result.bytesRead));
      }
      const data = Buffer.concat(chunks);
      budget.bytes += data.length; await mkdir(path.dirname(target), { recursive: true, mode: 0o700 }); await writeFile(target, data, { mode: 0o600 });
    } finally { await file.close(); }
  }
  private async snapshot(project: string, work: string, budget = { bytes: 0 }) {
    const files = new ProjectFiles(project); const source = path.join(work, 'source');
    await mkdir(source, { recursive: true, mode: 0o700 });
    for (const relative of await files.list()) {
      if ((relative.split('/').some(p => ['.serena', '.clangd', '.cache', '.vscode', '.idea'].includes(p.toLowerCase())) || /(^|\/)(opencode\.jsonc?|\.mcp\.json|compile_flags\.txt)$/i.test(relative))) continue;
      const original = await files.resolve(relative); const stat = await lstat(original);
      if (stat.isFile() && stat.size <= 2 * 1024 * 1024) await this.copy(original, path.join(source, relative), budget, 2 * 1024 * 1024);
    }
    return source;
  }
  private buildWorkerLaunch(service: string, work: string, paths: ExtensionPaths, configPath: string) {
    const node = service === 'playwright';
    const executable = node ? process.execPath : paths.python(service);
    const argv = node ? [paths.nodeWorker, configPath] : ['-I', '-B', paths.pythonWorker, configPath];
    const binary = process.platform === 'win32' ? paths.python(service) : executable;
    const launchArgs = process.platform === 'win32' ? ['-I', '-B', paths.supervisor, executable, ...argv] : argv;
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows';
    const pathEntries = [path.dirname(paths.git), ...(process.platform === 'win32' ? [path.join(systemRoot, 'System32')] : [])];
    const env: NodeJS.ProcessEnv = {
      HOME: work, USERPROFILE: work, APPDATA: work, LOCALAPPDATA: work,
      PATH: pathEntries.join(path.delimiter),
      ...(node ? { NODE_PATH: paths.node } : {}),
      TEMP: work, TMP: work,
      ELECTRON_RUN_AS_NODE: '1',
      PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8',
      DO_NOT_TRACK: '1',
    };
    for (const key of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'SystemDrive', 'ComSpec', 'COMSPEC', 'PATHEXT', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    if (process.platform === 'win32') {
      env.SystemRoot ??= systemRoot;
      env.WINDIR ??= systemRoot;
      env.ComSpec ??= path.join(systemRoot, 'System32/cmd.exe');
    }
    return { binary, launchArgs, env };
  }
  private async callSerenaCached(
    a: { operation: 'overview' | 'definition' | 'references'; path: string; symbol?: string },
    project: string,
    signal?: AbortSignal,
  ): Promise<McpToolResult> {
    const files = new ProjectFiles(project);
    await files.resolve(a.path);
    await this.verify();
    signal?.throwIfAborted();
    const key = this.projectKey(project);
    let entry = this.serenaCache.get(key);
    if (entry && (entry.needsFullRefresh || entry.client.stopping || entry.closing)) {
      await this.evictSerenaEntry(entry).catch(() => {});
      entry = undefined;
    }
    let cacheReused = Boolean(entry);
    if (!entry) {
      while (this.serenaCache.size >= SERENA_MAX_CACHED_PROJECTS) {
        const oldest = [...this.serenaCache.values()].sort((x, y) => x.lastUsedAt - y.lastUsedAt)[0];
        if (!oldest) break;
        await this.evictSerenaEntry(oldest).catch(() => {});
      }
      const base = path.join(this.root, 'mcp-work');
      await mkdir(base, { recursive: true, mode: 0o700 });
      const work = await mkdtemp(path.join(base, 'serena-'));
      const paths = this.paths();
      try {
        const source = await this.snapshot(project, work);
        const config = path.join(work, 'worker.json');
        await writeFile(config, JSON.stringify({ service: 'serena', work, site: paths.site('serena'), project, git: paths.git, clangd: paths.clangd, trace: !!this.options.paths }), { mode: 0o600 });
        const { binary, launchArgs, env } = this.buildWorkerLaunch('serena', work, paths, config);
        const newEntry: SerenaCacheEntry = {
          key,
          project,
          work,
          source,
          client: undefined as unknown as PrivateMcpClient,
          workerStderr: '',
          queue: Promise.resolve(),
          dirtyPaths: new Set(),
          needsFullRefresh: false,
          lastUsedAt: Date.now(),
          idleTimer: setTimeout(() => { void this.evictSerenaEntry(newEntry).catch(() => {}); }, SERENA_IDLE_TTL_MS),
        };
        newEntry.idleTimer.unref?.();
        const collectDiagnostic = (text: string) => {
          newEntry.workerStderr = (newEntry.workerStderr + text).slice(-65536);
          this.options.diagnostic?.(text);
        };
        const client = new PrivateMcpClient({ executable: binary, args: launchArgs, cwd: work, env, allowedTools: [...SERENA_TOOLS], timeout: 90000, diagnostic: collectDiagnostic });
        newEntry.client = client;
        this.clients.add(client);
        this.serenaCache.set(key, newEntry);
        entry = newEntry;
      } catch (error) {
        await rm(work, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    }

    const activeEntry = entry;
    const runCall = async (): Promise<McpToolResult> => {
      signal?.throwIfAborted();
      if (this.stopped || activeEntry.closing) throw new Error('MCP 종료가 확인되지 않았거나 앱이 중지되었습니다. 새 실행을 차단합니다.');
      await this.syncSerenaDirtyPaths(activeEntry);
      await access(path.join(activeEntry.source, a.path));
      const tool = { overview: 'get_symbols_overview', definition: 'find_symbol', references: 'find_referencing_symbols' }[a.operation];
      const parameters = {
        relative_path: a.path,
        max_answer_chars: 50000,
        ...(a.operation === 'overview' ? { depth: 1 } : a.operation === 'definition' ? { name_path_pattern: a.symbol, include_body: true } : { name_path: a.symbol }),
      };
      const note = `Actual Serena + clangd (${cacheReused ? 'warm session snapshot' : 'fresh snapshot'}). Snapshot limited to 4,000 files, 2 MiB/file, 256 MiB total. Only project-local include paths, macros and -std are retained; unavailable SDK/system headers and discarded compiler options can reduce accuracy. No compilation database means inferred flags. No text-search result is reported as semantic success.`;
      const onAbort = () => { void this.evictSerenaEntry(activeEntry).catch(() => {}); };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        activeEntry.lastUsedAt = Date.now();
        clearTimeout(activeEntry.idleTimer);
        activeEntry.idleTimer = setTimeout(() => { void this.evictSerenaEntry(activeEntry).catch(() => {}); }, SERENA_IDLE_TTL_MS);
        activeEntry.idleTimer.unref?.();
        const result = await activeEntry.client.call(tool, parameters, signal);
        const context = await readFile(path.join(activeEntry.work, 'analysis-context.json'), 'utf8').catch(() => '{}');
        result.content.unshift({ type: 'text', text: 'Compilation context: ' + context });
        result.content.unshift({ type: 'text', text: `Source: serena MCP\n${note}\n` });
        return result;
      } catch (callError) {
        const markers = extractMcpDiagnosticMarkers(activeEntry.workerStderr);
        await atomicJSON(path.join(this.root, 'diagnostics', 'mcp-extensions-status.json'), {
          schemaVersion: 1,
          component: 'mcp-extensions',
          recordedAt: new Date().toISOString(),
          tool: 'semantic_symbols',
          service: 'serena',
          failureCode: activeEntry.client.failureCode ?? 'call-failed',
          markers,
        }).catch(() => {});
        await this.evictSerenaEntry(activeEntry).catch(() => {});
        if (callError instanceof Error && callError.message === 'MCP 프로세스가 종료되었습니다.' && markers.length) {
          throw new Error(`MCP 프로세스가 종료되었습니다. [${markers.join(', ')}]`);
        }
        throw callError;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    };

    const queued = activeEntry.queue.then(runCall, runCall);
    activeEntry.queue = queued.then(() => undefined, () => undefined);
    return queued;
  }
  async call(name: string, args: unknown, project: string, signal?: AbortSignal): Promise<McpToolResult> {
    if (this.stopped || this.uncertain || this.stopping.size || [...this.clients].some(c => c.stopping)) throw new Error('MCP 종료가 확인되지 않았거나 앱이 중지되었습니다. 새 실행을 차단합니다.');
    signal?.throwIfAborted();
    if (name === 'git_inspect') {
      const a = z.object({ operation: z.enum(['status', 'diff', 'staged', 'log', 'show']), revision: z.string().regex(/^[a-zA-Z0-9_./~^{}@+-]{1,128}$/).refine(s => !s.startsWith('-')).optional(), paths: z.array(relative).max(32).optional(), statuses: z.array(z.string().regex(/^[MADRCUT?!]$/)).max(8).optional(), limit: z.number().int().min(1).max(500).optional() }).strict().parse(args);
      this.git ??= new GitTools(this.root, this.resources, this.options.approve, () => this.verify(), this.paths().git);
      const result = await this.git.inspect(project, a, signal);
      return { isError: result.status !== 'ok', content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
    if (name === 'semantic_symbols') {
      const a = z.object({ operation: z.enum(['overview', 'definition', 'references']), path: relative, symbol: z.string().min(1).max(512).optional() }).strict().parse(args);
      if (a.operation !== 'overview' && !a.symbol) throw new Error('심볼 이름이 필요합니다.');
      return this.callSerenaCached(a, project, signal);
    }
    await this.verify(); signal?.throwIfAborted();
    const base = path.join(this.root, 'mcp-work'); await mkdir(base, { recursive: true, mode: 0o700 });
    const work = await mkdtemp(path.join(base, 'run-')); const paths = this.paths(); const files = new ProjectFiles(project);
    let client: PrivateMcpClient | undefined; let proxy: BrowserProxy | undefined;
    const abort = () => {
      if (!client) return;
      const stop = client.close(); this.stopping.add(stop);
      void stop.catch(() => { this.uncertain = true; }).finally(() => this.stopping.delete(stop));
    };
    try {
      let service: string; let tool: string; let parameters: Record<string, unknown>; let note = ''; let screenshot = false;
      let extra: Record<string, unknown> = {};
      if (name === 'data_query') {
        const a = z.object({ paths: z.array(relative).min(1).max(8), sql: z.string().min(1).max(32000) }).strict().parse(args);
        const inputs = []; const budget = { bytes: 0 };
        for (const [i, relative] of a.paths.entries()) {
          if (!/\.(csv|tsv|parquet|duckdb)$/i.test(relative)) throw new Error('CSV/TSV/Parquet/로컬 DuckDB만 지원합니다.');
          const target = path.join(work, 'input', String(i) + path.extname(relative).toLowerCase()); await this.copy(await files.resolve(relative), target, budget); inputs.push(target);
        }
        service = 'duckdb'; tool = 'execute_query'; parameters = { sql: a.sql }; extra.inputs = inputs;
        note = 'Local-only DuckDB, one SELECT; 15-second query budget, 256 MiB memory, 200 rows. SQL cannot change settings, install extensions or access unselected files.';
      } else if (name === 'browser_check') {
        const a = z.object({ url: z.string().max(4096), screenshot: z.boolean().default(false) }).strict().parse(args);
        screenshot = a.screenshot;
        const url = BrowserProxy.target(a.url, this.options.reservedPorts?.());
        await access(paths.browser).catch(() => { throw new Error('고정 브라우저 번들이 없습니다. 사용자 PC에서 다운로드하거나 개인 브라우저를 재사용하지 않습니다.'); });
        if (!await this.options.approve('로컬 개발 페이지 검증 승인', `도구: Playwright MCP\n대상: ${url.href}\n이 origin의 페이지 스크립트와 GET/HEAD 요청이 실행됩니다. POST, 외부 origin, WebSocket, 개인 프로필은 차단합니다.\n화면 캡처: ${a.screenshot ? '포함' : '없음'}`, signal)) throw new Error('브라우저 검증을 취소했습니다.');
        signal?.throwIfAborted(); if (this.stopped) throw new Error('앱이 중지되었습니다.');
        proxy = new BrowserProxy(url); await proxy.start(); service = 'playwright';
        extra = { browser: paths.browser, proxy: proxy.url, origin: url.origin, node: paths.node, testNoSandbox: paths.testNoSandbox === true };
        tool = 'browser_navigate';
        parameters = { url: url.href };
        note = `Local development page only (${url.origin}); isolated browser; no interaction or JavaScript execution tools exposed.`;
      } else throw new Error('등록되지 않은 확장 도구입니다.');
      signal?.throwIfAborted(); if (this.stopped) throw new Error('앱이 중지되었습니다.');
      const config = path.join(work, 'worker.json');
      await writeFile(config, JSON.stringify({ service, work, site: paths.site(service), project, git: paths.git, clangd: paths.clangd, trace: !!this.options.paths, ...extra }), { mode: 0o600 });
      const node = service === 'playwright';
      const { binary, launchArgs, env } = this.buildWorkerLaunch(service, work, paths, config);
      let workerStderr = '';
      const collectDiagnostic = (text: string) => {
        workerStderr = (workerStderr + text).slice(-65536);
        this.options.diagnostic?.(text);
      };
      const allowedTools = service === 'playwright' ? ['browser_navigate', 'browser_snapshot', 'browser_console_messages', 'browser_take_screenshot', 'browser_close'] : [tool];
      client = new PrivateMcpClient({ executable: binary, args: launchArgs, cwd: work, env, allowedTools, timeout: 90000, diagnostic: collectDiagnostic });
      this.clients.add(client); signal?.addEventListener('abort', abort, { once: true }); signal?.throwIfAborted();
      let result: McpToolResult;
      try {
        result = await client.call(tool, parameters, signal);
        if (node && !result.isError) {
          const append = (next: McpToolResult) => { result.content.push(...next.content); if (next.isError) result.isError = true; };
          append(await client.call('browser_snapshot', {}, signal));
          append(await client.call('browser_console_messages', { level: 'error' }, signal));
          if (screenshot)
            append(await client.call('browser_take_screenshot', { type: 'png', fullPage: false }, signal));
          note += ` Blocked proxy requests: ${proxy!.blocked}.`;
        }
      } catch (callError) {
        const markers = extractMcpDiagnosticMarkers(workerStderr);
        await atomicJSON(path.join(this.root, 'diagnostics', 'mcp-extensions-status.json'), {
          schemaVersion: 1,
          component: 'mcp-extensions',
          recordedAt: new Date().toISOString(),
          tool: name,
          service,
          failureCode: client.failureCode ?? 'call-failed',
          markers,
        }).catch(() => {});
        if (callError instanceof Error && callError.message === 'MCP 프로세스가 종료되었습니다.' && markers.length) {
          throw new Error(`MCP 프로세스가 종료되었습니다. [${markers.join(', ')}]`);
        }
        throw callError;
      }
      result.content.unshift({ type: 'text', text: `Source: ${service} MCP\n${note}\n` });
      return result;
    } finally {
      signal?.removeEventListener('abort', abort);
      try { await client?.close(); } catch (error) { this.uncertain = true; throw error; }
      finally { if (client) this.clients.delete(client); await proxy?.close(); if (!this.uncertain) await rm(work, { recursive: true, force: true }); }
    }
  }
  async close() {
    this.stopped = true;
    const cachedStops = [...this.serenaCache.values()].map(entry => this.evictSerenaEntry(entry));
    const results = await Promise.allSettled([
      ...cachedStops,
      ...[...this.clients].map(client => client.close()),
      ...(this.git ? [this.git.close()] : []),
    ]);
    if (results.some(r => r.status === 'rejected')) { this.uncertain = true; throw new Error('MCP 자식 프로세스 중지를 확인하지 못했습니다.'); }
  }
}
