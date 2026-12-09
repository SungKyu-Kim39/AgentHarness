import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';

export interface CliRelayOptions {
  targetUrl: string;
  clientToken: string;
  password?: string;
}

/**
 * Localhost-only HTTP/SSE relay for a single Ned CLI client process.
 * Injects the cryptographic X-Ned-Client-Token header so the shared SidecarProxy
 * binds every OpenCode CLI request to this terminal's worktree and execution policy.
 */
export class CliRelay {
  private server?: Server;
  private boundUrl = '';

  constructor(private readonly options: CliRelayOptions) {}

  get url() {
    return this.boundUrl;
  }

  async start(): Promise<string> {
    const base = new URL(this.options.targetUrl);
    if (base.hostname !== '127.0.0.1' || base.protocol !== 'http:') {
      throw new Error('CLI 릴레이는 로컬 127.0.0.1 호스트만 연결할 수 있습니다.');
    }
    const defaultAuth = this.options.password
      ? 'Basic ' + Buffer.from('opencode:' + this.options.password).toString('base64')
      : undefined;

    this.server = createServer((req, res) => {
      try {
        const target = new URL(req.url ?? '/', base);
        if (target.origin !== base.origin) {
          res.writeHead(403).end();
          return;
        }
        const headers: IncomingHttpHeaders = { ...req.headers };
        headers.host = base.host;
        headers['x-ned-client-token'] = this.options.clientToken;
        headers['accept-encoding'] = 'identity';
        if (!headers.authorization && defaultAuth) {
          headers.authorization = defaultAuth;
        }
        const upstream = request(target, { method: req.method, headers }, upstreamRes => {
          const responseHeaders = { ...upstreamRes.headers };
          delete responseHeaders['transfer-encoding'];
          res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
          upstreamRes.pipe(res);
          upstreamRes.on('error', () => res.destroy());
        });
        req.once('aborted', () => upstream.destroy());
        res.once('close', () => upstream.destroy());
        upstream.once('error', () => {
          if (!res.headersSent) res.writeHead(502).end();
          else res.destroy();
        });
        req.pipe(upstream);
      } catch {
        if (!res.headersSent) res.writeHead(400).end();
        else res.destroy();
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('CLI 릴레이 포트 할당 실패');
    }
    this.boundUrl = `http://127.0.0.1:${address.port}`;
    return this.boundUrl;
  }

  async close() {
    this.server?.closeAllConnections();
    await new Promise<void>(resolve => {
      if (!this.server?.listening) resolve();
      else this.server.close(() => resolve());
    });
    this.boundUrl = '';
  }
}
