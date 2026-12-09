import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import path from 'node:path';
import type { Credentials } from './native-control';
import type { CliClientContext } from './ned/cli-policy';

export interface CliProxyHooks {
  resolveClient(token: string): CliClientContext | undefined;
  listCommands(client: CliClientContext): Promise<Array<{ name: string; description?: string }>>;
  onSessionCreated(session: string, client: CliClientContext): Promise<void> | void;
  ensureSessionAccess(session: string, client: CliClientContext): Promise<'allowed' | 'missing' | 'denied'>;
  preparePrompt(session: string, client: CliClientContext, body: Record<string, unknown>): Promise<void>;
  expandCommand(session: string, client: CliClientContext, name: string, args: string): Promise<string | undefined>;
  onSessionMode(session: string, agent: string): Promise<void> | void;
  onSessionDeleted(session: string): Promise<void> | void;
}

export interface SessionProxyHooks {
  cancelSession(session: string): void | Promise<void>;
  resumeSession(session: string, body?: { id?: unknown; text?: unknown }): void | Promise<void>;
}

const LOCATION_SCOPED_GET = /^\/api\/(?:location|command|file|agent|vcs|form)(?:\/|$)/;
const BLOCKED_ENV_KEY = /^(?:OPENCODE_|ELECTRON_|NODE_OPTIONS$|NODE_EXTRA_CA_CERTS$|LD_|DYLD_|HTTP_PROXY$|HTTPS_PROXY$|ALL_PROXY$|SSL_CERT_)/i;

function normalizePathKey(p: string) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isDirectoryWithinScope(rootDir: string, candidateDir: string): boolean {
  if (!path.isAbsolute(candidateDir)) return false;
  const base = normalizePathKey(rootDir);
  const target = normalizePathKey(candidateDir);
  const relative = path.relative(base, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function readSingleHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value[0];
  return undefined;
}

function forbidden(res: import('node:http').ServerResponse, message = 'Ned 앱 정책으로 이 실행·설정 변경 경로가 차단되었습니다.') {
  res.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message }));
}

/** Native API boundary: no global config writes, remote connections or saved approvals. */
export class SidecarProxy {
  private server?: Server;
  constructor(
    private backend: Credentials,
    private sessions?: SessionProxyHooks,
    private cli?: CliProxyHooks,
  ) {}

  async start(): Promise<Credentials> {
    this.server = createServer(async (req, res) => {
      const auth = 'Basic ' + Buffer.from('opencode:' + this.backend.password).toString('base64');
      if (req.headers.authorization !== auth) { res.writeHead(401).end(); return; }
      try {
        const target = new URL(req.url ?? '/', this.backend.url);
        if (target.origin !== new URL(this.backend.url).origin) { res.writeHead(403).end(); return; }
        let pathname = decodeURIComponent(target.pathname).replace(/\/{2,}/g, '/');

        const rawClientToken = readSingleHeader(req.headers, 'x-ned-client-token');
        let client: CliClientContext | undefined;
        if (rawClientToken !== undefined) {
          client = this.cli?.resolveClient(rawClientToken);
          if (!client) { forbidden(res, '유효하지 않은 Ned CLI 클라이언트 토큰입니다.'); return; }
        }

        const method = (req.method ?? 'GET').toUpperCase();
        const modifying = !['GET', 'HEAD', 'OPTIONS'].includes(method);
        const sessionMatch = /^\/api\/session\/([^/]+)(?:\/(.*))?$/.exec(pathname);
        const sessionId = sessionMatch && sessionMatch[1] !== 'active' && sessionMatch[1] !== 'global'
          ? sessionMatch[1]
          : undefined;
        const sessionSubpath = sessionMatch?.[2] ?? '';

        if (client) {
          const dirHeader = readSingleHeader(req.headers, 'x-opencode-directory');
          if (dirHeader) {
            let decodedDir = dirHeader;
            try { decodedDir = decodeURIComponent(dirHeader); } catch { /* keep raw */ }
            if (!isDirectoryWithinScope(client.cwd, decodedDir)) {
              forbidden(res, 'CLI 작업 디렉터리 범위를 벗어난 요청입니다.');
              return;
            }
          }
          if (modifying && (/^\/api\/worktree(?:\/|$)/.test(pathname) || pathname === '/api/location/reload')) {
            forbidden(res, 'Ned CLI에서는 외부 worktree 생성이나 전역 리로드를 허용하지 않습니다.');
            return;
          }
          if (method === 'GET' && LOCATION_SCOPED_GET.test(pathname)) {
            const requested = target.searchParams.get('location[directory]') ?? target.searchParams.get('directory');
            if (requested) {
              if (!isDirectoryWithinScope(client.cwd, requested)) {
                forbidden(res, 'CLI 작업 디렉터리 범위를 벗어난 경로 조회는 허용되지 않습니다.');
                return;
              }
            } else {
              target.searchParams.set('location[directory]', client.cwd);
            }
          }
          if (sessionId) {
            const access = await this.cli!.ensureSessionAccess(sessionId, client);
            if (access === 'denied' || (access === 'missing' && (method !== 'GET' || sessionSubpath !== ''))) {
              forbidden(res, '현재 CLI 작업 디렉터리에 속하지 않은 세션입니다.');
              return;
            }
          }
        }

        let operation = /^\/api\/session\/([^/]+)\/(interrupt|prompt)$/.exec(pathname);
        if (method === 'POST' && operation?.[2] === 'interrupt') await this.sessions?.cancelSession(operation[1]);

        const isCliCommand = Boolean(client && method === 'POST' && sessionId && sessionSubpath === 'command');
        if (modifying && !isCliCommand && (
          /^\/api\/(?:experimental\/(?:config|mcp)|config|integration|credential|plugin|mcp|pty|shell|schedule|server|permission\/saved)(?:\/|$)/.test(pathname) ||
          /^\/api\/session\/[^/]+\/(?:shell|command|move|background|synthetic)(?:\/|$)/.test(pathname) ||
          pathname === '/api/experimental/session/import'
        )) { forbidden(res); return; }

        const chunks: Buffer[] = []; let size = 0;
        for await (const bytes of req) { size += bytes.length; if (size > 8 * 1024 * 1024) throw new Error('Request too large'); chunks.push(bytes); }
        let body = Buffer.concat(chunks);

        let prompt = method === 'POST' && operation?.[2] === 'prompt';
        let switchedAgent: string | undefined;

        if ((prompt || isCliCommand) && (!body.length || !/application\/json/i.test(req.headers['content-type'] ?? ''))) {
          res.writeHead(400).end(); return;
        }

        if (body.length && /application\/json/i.test(req.headers['content-type'] ?? '')) {
          const document = JSON.parse(body.toString());
          if (document.permissions !== undefined) {
            if (method === 'POST' && pathname === '/api/session' && (document.permissions === null || (Array.isArray(document.permissions) && document.permissions.length === 0))) delete document.permissions;
            else { res.writeHead(403).end(); return; }
          }
          if (/^\/api\/session\/[^/]+\/permission\/[^/]+\/reply$/.test(pathname) && document.decision === 'always') document.decision = 'once';

          if (client) {
            if (method === 'POST' && pathname === '/api/session') {
              const requestedDir = typeof document.location?.directory === 'string'
                ? document.location.directory
                : (typeof document.directory === 'string' ? document.directory : undefined);
              if (requestedDir && !isDirectoryWithinScope(client.cwd, requestedDir)) {
                forbidden(res, 'CLI 작업 디렉터리 외부에서 세션을 생성할 수 없습니다.');
                return;
              }
              const targetDir = requestedDir ? path.resolve(requestedDir) : client.cwd;
              document.location = { ...(document.location && typeof document.location === 'object' ? document.location : {}), directory: targetDir };
              if ('directory' in document) delete document.directory;
            }
            if (isCliCommand && sessionId) {
              const cmdName = typeof document.name === 'string' ? document.name.trim() : '';
              const cmdArgs = typeof document.arguments === 'string' ? document.arguments : '';
              if (!/^(?:skill|mcp)-/.test(cmdName)) {
                forbidden(res);
                return;
              }
              const expanded = await this.cli!.expandCommand(sessionId, client, cmdName, cmdArgs);
              if (!expanded) {
                forbidden(res, '사용할 수 없는 Ned 슬래시 명령입니다.');
                return;
              }
              pathname = `/api/session/${encodeURIComponent(sessionId)}/prompt`;
              target.pathname = pathname;
              operation = /^\/api\/session\/([^/]+)\/(interrupt|prompt)$/.exec(pathname);
              prompt = true;
              for (const key of Object.keys(document)) delete document[key];
              document.text = expanded;
            }
            if (prompt && sessionId) {
              await this.cli!.preparePrompt(sessionId, client, document);
            }
            if (method === 'POST' && sessionId && sessionSubpath === 'agent' && typeof document.agent === 'string') {
              switchedAgent = document.agent;
            }
            if (method === 'PUT' && sessionId && sessionSubpath === 'environment' && document.variables && typeof document.variables === 'object') {
              const sanitized: Record<string, string> = {};
              for (const [key, value] of Object.entries(document.variables)) {
                if (typeof value !== 'string' || BLOCKED_ENV_KEY.test(key)) continue;
                sanitized[key] = value;
              }
              document.variables = sanitized;
            }
          }

          if (prompt) await this.sessions?.resumeSession(operation![1], document);
          body = Buffer.from(JSON.stringify(document));
        }

        const forwardHeaders: IncomingHttpHeaders = { ...req.headers };
        delete forwardHeaders['x-ned-client-token'];
        forwardHeaders.host = new URL(this.backend.url).host;
        forwardHeaders.authorization = auth;
        forwardHeaders['accept-encoding'] = 'identity';
        forwardHeaders['content-length'] = String(body.length);

        const isConfigRedaction = method === 'GET' && /^\/api\/(?:config|provider|model)(?:\/|$)/.test(pathname);
        const isCliSessionCreate = Boolean(client && method === 'POST' && pathname === '/api/session');
        const isCliSessionFork = Boolean(client && method === 'POST' && sessionId && sessionSubpath === 'fork');
        const isCliSessionList = Boolean(client && method === 'GET' && pathname === '/api/session');
        const isCliCommandList = Boolean(client && method === 'GET' && pathname === '/api/command');
        const isCliSessionDelete = Boolean(client && method === 'DELETE' && sessionId && sessionSubpath === '');
        const needsBuffer = isConfigRedaction || isCliSessionCreate || isCliSessionFork || isCliSessionList || isCliCommandList;

        const upstream = request(target, { method, headers: forwardHeaders }, response => {
          const headers = { ...response.headers }; delete headers['transfer-encoding'];
          const status = response.statusCode ?? 502;
          if (needsBuffer) {
            const pieces: Buffer[] = []; let bytes = 0;
            response.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) response.destroy(); else pieces.push(chunk); });
            response.on('end', () => {
              void (async () => {
                try {
                  const rawText = Buffer.concat(pieces).toString();
                  if (status < 200 || status >= 300) {
                    delete headers['content-length'];
                    res.writeHead(status, headers).end(rawText);
                    return;
                  }
                  const parsed = rawText ? JSON.parse(rawText) : undefined;
                  if (isConfigRedaction) {
                    const clean = JSON.stringify(parsed, (key, value) => /^(apikey|authorization|password|token)$/i.test(key) ? undefined : value);
                    delete headers['content-length'];
                    res.writeHead(status, headers).end(clean);
                    return;
                  }
                  if ((isCliSessionCreate || isCliSessionFork) && client) {
                    const createdId = typeof parsed?.data?.id === 'string'
                      ? parsed.data.id
                      : (typeof parsed?.id === 'string' ? parsed.id : undefined);
                    if (createdId) await this.cli!.onSessionCreated(createdId, client);
                  }
                  if (isCliSessionList && client && parsed && Array.isArray(parsed.data)) {
                    parsed.data = parsed.data.filter((item: any) => {
                      const dir = item?.location?.directory;
                      return typeof dir === 'string' && isDirectoryWithinScope(client!.cwd, dir);
                    });
                  }
                  if (isCliCommandList && client && parsed && Array.isArray(parsed.data)) {
                    const extra = await this.cli!.listCommands(client).catch(() => []);
                    const existing = new Set<string>(parsed.data.map((item: any) => String(item?.name ?? '')));
                    for (const cmd of extra) {
                      if (!existing.has(cmd.name)) {
                        parsed.data.push(cmd);
                        existing.add(cmd.name);
                      }
                    }
                  }
                  delete headers['content-length'];
                  res.writeHead(status, headers).end(JSON.stringify(parsed));
                } catch {
                  if (!res.headersSent) res.writeHead(502).end();
                  else res.destroy();
                }
              })();
            });
          } else {
            if (client && status >= 200 && status < 300) {
              if (switchedAgent && sessionId) void Promise.resolve(this.cli!.onSessionMode(sessionId, switchedAgent)).catch(() => {});
              if (isCliSessionDelete && sessionId) void Promise.resolve(this.cli!.onSessionDeleted(sessionId)).catch(() => {});
            }
            res.writeHead(status, headers);
            response.pipe(res);
          }
          response.on('error', () => res.destroy());
        });
        req.once('aborted', () => upstream.destroy()); res.once('close', () => upstream.destroy());
        upstream.once('error', () => { if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); });
        upstream.end(body);
      } catch { if (!res.headersSent) res.writeHead(400).end(); else res.destroy(); }
    });
    await new Promise<void>((resolve, reject) => { this.server!.once('error', reject); this.server!.listen(0, '127.0.0.1', resolve); });
    const address = this.server.address(); if (!address || typeof address === 'string') throw new Error('API 중계 포트 할당 실패');
    return { url: `http://127.0.0.1:${address.port}`, password: this.backend.password };
  }

  async close() {
    this.server?.closeAllConnections();
    await new Promise<void>(resolve => { if (!this.server?.listening) resolve(); else this.server.close(() => resolve()); });
  }
}
