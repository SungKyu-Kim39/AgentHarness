import { createServer, request as httpRequest, type ClientRequest, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash, randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { AgentConfig } from '../shared/contracts';
import { isCompaction, summaryRequest, summaryOutcome, summaryUsage, withSummaryUsage } from './compaction-policy';
import { contextualToolGuidance, hideUnrequestedTools, type ToolVisibilityOptions } from './skill-routing';
import { classifyModelHttpError, modelRequestShape, modelHttpExplanation } from './model-http-error';
import { userMcpModelToolName } from '../shared/user-mcp';
import { trustedCaCertificates } from './tls-ca';

export interface ModelTransport {
  timeout?: unknown;
  headerTimeout?: unknown;
  chunkTimeout?: unknown;
}
export interface ModelFailure {
  schemaVersion: 1; recordedAt: string; code: string; phase: string;
  elapsedMs: number; requestBytes: number; responseBytes: number; streaming: boolean;
  upstreamStatus?: number; osError?: string;
  attempts?: number;
  httpError?: ReturnType<typeof classifyModelHttpError>;
  requestShape?: ReturnType<typeof modelRequestShape>;
}
export interface CompactionTarget {
  baseUrl: string;
  apiKey: string;
  id: string;
  outputLimit?: number;
}
export interface ModelActivityEvent {
  requestId: string;
  model: string;
  sessionId?: string;
  parentSessionId?: string;
  compacting: boolean;
  phase: 'waiting' | 'streaming' | 'completed' | 'failed';
  startedAt: number;
  elapsedMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  contextLimit?: number;
}
export interface ModelGatewayOptions {
  compactionTarget?: CompactionTarget;
  contextLimit?: number;
  onActivity?: (event: ModelActivityEvent) => void;
  hasConductor?: (sessionId?: string, parentSessionId?: string) => Promise<boolean>;
  toolVisibility?: (sessionId?: string, parentSessionId?: string) => Promise<ToolVisibilityOptions | undefined>;
}
function extractUsageNumbers(usage: unknown): { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const record = usage as Record<string, unknown>;
  const promptTokens = typeof record.prompt_tokens === 'number' && Number.isFinite(record.prompt_tokens)
    ? record.prompt_tokens
    : typeof record.input_tokens === 'number' && Number.isFinite(record.input_tokens)
      ? record.input_tokens
      : undefined;
  const completionTokens = typeof record.completion_tokens === 'number' && Number.isFinite(record.completion_tokens)
    ? record.completion_tokens
    : typeof record.output_tokens === 'number' && Number.isFinite(record.output_tokens)
      ? record.output_tokens
      : undefined;
  const totalTokens = typeof record.total_tokens === 'number' && Number.isFinite(record.total_tokens)
    ? record.total_tokens
    : promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : undefined;
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined) return undefined;
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}
const localSessionId = (header: string | string[] | undefined) =>
  typeof header === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(header) ? header : undefined;
const duration = (value: unknown, fallback: number | false): number | false =>
  value === false ? false : typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 86400000 ? value : fallback;

function turnCacheFingerprint(
  messages: unknown,
  rea: boolean | undefined,
  requestContext: string | undefined,
  visibility: ToolVisibilityOptions | undefined,
  visibleToolNames: readonly string[],
): string {
  const hash = createHash('sha256');
  const list = Array.isArray(messages) ? messages : [];
  let lastUser = '';
  let userCount = 0;
  for (const item of list) {
    if (item && typeof item === 'object' && (item as any).role === 'user') {
      userCount++;
      const c = (item as any).content;
      lastUser = typeof c === 'string'
        ? c
        : Array.isArray(c)
          ? c.filter((p: any) => p?.type === 'text' && typeof p.text === 'string').map((p: any) => p.text).join('\n')
          : '';
    }
  }
  hash.update(String(userCount)).update('\0').update(lastUser.slice(-8000)).update('\0');
  hash.update(String(Boolean(rea))).update('\0').update(JSON.stringify(visibility ?? {})).update('\0');
  hash.update(requestContext ?? '').update('\0').update(visibleToolNames.join(','));
  return hash.digest('hex');
}

/** Exact-endpoint transport. Neither response bodies nor credentials enter diagnostics. */
export class ModelGateway {
  readonly token = randomBytes(32).toString('hex');
  baseUrl = '';
  private server?: Server;
  private requests = new Set<AbortController>();
  private turnGuidanceCache = new Map<string, { fingerprint: string; guidance: string | undefined }>();
  constructor(private config: AgentConfig, private transport: ModelTransport = {}, private diagnostic?: (event: ModelFailure) => void,
    private skillContext?: (messages: unknown, requestBytes: number, sessionId?: string, parentSessionId?: string) => Promise<string | undefined>, private outputLimit = 4096, private behavior: 'ned' | 'native' = 'ned',
    private reaRequested?: (sessionId?: string, parentSessionId?: string) => boolean,
    private toolRequestContext?: (sessionId?: string, parentSessionId?: string) => string | undefined,
    private userMcpContext?: (sessionId: string) => Promise<{ grant: string; names: string[]; guidance: string } | undefined>,
    private options?: ModelGatewayOptions) {}
  async start() {
    this.server = createServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${this.token}`) { res.writeHead(401).end(); return; }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(403).end(); return; }
      const abort = new AbortController(); this.requests.add(abort);
      const requestId = randomBytes(8).toString('hex');
      const started = Date.now(); const timers = new Map<string, ReturnType<typeof setTimeout>>();
      let upstream: ClientRequest | undefined, finished = false, phase = 'request';
      let requestBytes = 0, responseBytes = 0, streaming = false, upstreamStatus: number | undefined;
      let httpError: ModelFailure['httpError'], requestShape: ModelFailure['requestShape'];
      let activityStarted = false;
      let activeModelId = this.config.model.id;
      let activeCompacting = false;
      let activeSessionId: string | undefined;
      let activeParentSessionId: string | undefined;
      const emitActivity = (activityPhase: ModelActivityEvent['phase'], usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number }) => {
        if (!this.options?.onActivity) return;
        this.options.onActivity({
          requestId,
          model: activeModelId,
          ...(activeSessionId ? { sessionId: activeSessionId } : {}),
          ...(activeParentSessionId ? { parentSessionId: activeParentSessionId } : {}),
          compacting: activeCompacting,
          phase: activityPhase,
          startedAt: started,
          elapsedMs: Math.max(0, Date.now() - started),
          ...(usage ?? {}),
          ...(this.options.contextLimit ? { contextLimit: this.options.contextLimit } : {}),
        });
      };
      const cleanup = () => { for (const t of timers.values()) clearTimeout(t); timers.clear(); this.requests.delete(abort); };
      const fail = (code: string, message: string, http = 502, error?: unknown, wireCode?: string) => {
        if (finished) return; finished = true; cleanup();
        if (activityStarted) emitActivity('failed');
        const osCode = (error as NodeJS.ErrnoException)?.code;
        this.diagnostic?.({ schemaVersion: 1, recordedAt: new Date().toISOString(), code, phase, elapsedMs: Date.now()-started,
          requestBytes, responseBytes, streaming, ...(upstreamStatus ? { upstreamStatus } : {}),
          ...(httpError ? { httpError } : {}), ...(requestShape ? { requestShape } : {}),
          ...(typeof osCode === 'string' && /^[A-Z0-9_]{1,32}$/.test(osCode) ? { osError: osCode } : {}) });
        upstream?.destroy();
        if (res.destroyed) return;
        const body = JSON.stringify({ error: { message: message + ' [' + code + ']', type: 'ned_gateway', code: wireCode ?? code } });
        if (res.headersSent) { res.end('data: ' + body + '\n\n'); }
        else res.writeHead(http, { 'Content-Type': 'application/json' }).end(body);
      };
      const timer = (name: string, ms: number | false, code: string) => {
        const old = timers.get(name); if (old) clearTimeout(old); timers.delete(name);
        if (ms !== false) timers.set(name, setTimeout(() => fail(code, '사내 모델 응답 대기 시간이 초과되었습니다.', 504), ms));
      };
      abort.signal.addEventListener('abort', () => { if (!finished) { finished = true; cleanup(); if (activityStarted) emitActivity('failed'); upstream?.destroy(); if (!res.destroyed) res.destroy(); } }, { once: true });
      res.once('close', () => { if (!finished) abort.abort(); });
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          requestBytes += chunk.length;
          if (requestBytes > 32 * 1024 * 1024) { fail('LV_MODEL_REQUEST_SIZE', '모델 요청이 32 MiB 제한을 초과했습니다.', 413); return; }
          chunks.push(chunk);
        }
        let body: any;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { fail('LV_MODEL_REQUEST_JSON', '모델 요청 JSON이 올바르지 않습니다.', 400); return; }
        if (body?.model !== this.config.model.id) { finished = true; cleanup(); res.writeHead(403).end(); return; }
        const compacting = this.behavior === 'ned' && isCompaction(body), policy = this.config.compaction;
        const compactionTarget = compacting ? this.options?.compactionTarget : undefined;
        const upstreamModel = compactionTarget ?? { baseUrl: this.config.model.baseUrl, apiKey: this.config.model.apiKey, id: this.config.model.id, outputLimit: this.outputLimit };
        activeCompacting = compacting;
        activeModelId = upstreamModel.id;
        const summaryLimit = Math.min(upstreamModel.outputLimit ?? this.outputLimit, policy?.maxOutputTokens ?? 8192);
        const original = body;
        const withoutThinking = (policy?.disableQwenThinking ?? true) && /qwen/i.test(upstreamModel.id);
        if (compacting) {
          body = summaryRequest(original, summaryLimit, false, withoutThinking);
          body.model = upstreamModel.id;
        }
        const sessionId = localSessionId(req.headers['x-opencode-session-id']);
        const parentSessionId = localSessionId(req.headers['x-opencode-parent-session-id']);
        activeSessionId = sessionId;
        activeParentSessionId = parentSessionId;
        const rea = this.reaRequested?.(sessionId, parentSessionId);
        const requestContext = this.toolRequestContext?.(sessionId, parentSessionId);
        let visibility: ToolVisibilityOptions | undefined;
        if (this.behavior === 'ned' && !compacting) {
          if (this.options?.toolVisibility) {
            visibility = await this.options.toolVisibility(sessionId, parentSessionId).catch(() => undefined);
          } else if (this.options?.hasConductor) {
            visibility = { hasConductor: await this.options.hasConductor(sessionId, parentSessionId).catch(() => false) };
          }
        }
        if (this.behavior === 'ned' && this.skillContext && !compacting) {
          hideUnrequestedTools(body, rea, requestContext, visibility);
        }
        const customTool = Array.isArray(body.tools) ? body.tools.find((tool: any) => tool?.function?.name === userMcpModelToolName) : undefined;
        let mcpGuidance: string | undefined;
        if (customTool) {
          const selected = !compacting && !parentSessionId && sessionId && body.tool_choice !== 'none' ? await this.userMcpContext?.(sessionId) : undefined;
          if (!selected) body.tools = body.tools.filter((tool: any) => tool?.function?.name !== userMcpModelToolName);
          else {
            const properties = customTool.function.parameters?.properties;
            if (!properties?.grant || !properties?.tool) body.tools = body.tools.filter((tool: any) => tool !== customTool);
            else {
              properties.grant = { type: 'string', enum: [selected.grant] };
              properties.tool = { type: 'string', enum: selected.names };
              mcpGuidance = selected.guidance;
            }
          }
        }
        const visibleToolNames: string[] = Array.isArray(body.tools)
          ? body.tools.map((tool: any) => String(tool?.function?.name ?? '')).filter(Boolean)
          : [];
        let standardGuidance: string | undefined;
        if (this.behavior !== 'native' && !compacting && body.tool_choice !== 'none' && this.skillContext) {
          if (sessionId) {
            const fingerprint = turnCacheFingerprint(body.messages, rea, requestContext, visibility, visibleToolNames);
            const cached = this.turnGuidanceCache.get(sessionId);
            if (cached && cached.fingerprint === fingerprint) {
              standardGuidance = cached.guidance;
            } else {
              standardGuidance = await this.skillContext(body.messages, requestBytes, sessionId, parentSessionId);
              this.turnGuidanceCache.set(sessionId, { fingerprint, guidance: standardGuidance });
              if (this.turnGuidanceCache.size > 64) {
                const oldest = this.turnGuidanceCache.keys().next().value;
                if (oldest !== undefined) this.turnGuidanceCache.delete(oldest);
              }
            }
          } else {
            standardGuidance = await this.skillContext(body.messages, requestBytes, sessionId, parentSessionId);
          }
        }
        const toolNotes = this.behavior === 'ned' && !compacting && body.tool_choice !== 'none' && visibleToolNames.length
          ? contextualToolGuidance(visibleToolNames)
          : undefined;
        const guidance = [standardGuidance, toolNotes, mcpGuidance].filter(Boolean).join('\n\n');
        if (guidance && Array.isArray(body.messages)) {
          const first = body.messages[0];
          // Several OpenAI-compatible chat templates accept only one initial
          // system message. Retain the host policy and append reviewed guidance.
          if (first?.role === 'system' && typeof first.content === 'string')
            body.messages = [{ ...first, content: first.content + '\n\n' + guidance }, ...body.messages.slice(1)];
          else if (first?.role === 'system' && Array.isArray(first.content) && first.content.every((part: any) => part?.type === 'text' && typeof part.text === 'string'))
            body.messages = [{ ...first, content: [...first.content, { type: 'text', text: guidance }] }, ...body.messages.slice(1)];
          else body.messages = [{ role: 'system', content: guidance }, ...body.messages];
        }
        if (abort.signal.aborted) return;
        const target = new URL(upstreamModel.baseUrl.replace(/\/$/, '') + '/chat/completions');
        const totalMs = duration(this.transport.timeout, false);
        const headerMs = duration(this.transport.headerTimeout, false);
        const chunkMs = duration(this.transport.chunkTimeout, false);
        phase = 'headers';
        activityStarted = true;
        emitActivity('waiting');
        timer('total', totalMs, 'LV_MODEL_TOTAL_TIMEOUT');
        let attempt = 0, previousUsage: unknown;
        const dispatch = (requestBody: unknown) => {
        requestShape = modelRequestShape(requestBody);
        const bytes = Buffer.from(JSON.stringify(requestBody)); requestBytes = bytes.length;
        const currentAttempt = ++attempt;
        timer('headers', headerMs, 'LV_MODEL_HEADER_TIMEOUT');
        upstream = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, {
          method: 'POST', agent: false,
          ...(target.protocol === 'https:' ? { ca: trustedCaCertificates() } : {}),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${upstreamModel.apiKey}`, 'Content-Length': String(bytes.length) },
        }, response => {
          if (finished) { response.destroy(); return; }
          const old = timers.get('headers'); if (old) clearTimeout(old); timers.delete('headers');
          upstreamStatus = response.statusCode ?? 502;
          if (upstreamStatus < 200 || upstreamStatus >= 300) {
            const chunks: Buffer[] = []; let size = 0, reported = false;
            const report = () => {
              if (reported || finished || currentAttempt !== attempt) return; reported = true; clearTimeout(errorTimer);
              httpError = classifyModelHttpError(Buffer.concat(chunks).toString('utf8'));
              const wireCode =
                httpError.reason === 'context-limit' && upstreamStatus !== 429 && upstreamStatus! >= 400 && upstreamStatus! < 500
                  ? 'context_length_exceeded'
                  : undefined;
              fail('LV_MODEL_HTTP', `사내 모델 HTTP ${upstreamStatus}: ${modelHttpExplanation(httpError.reason)}`, upstreamStatus! >= 400 ? upstreamStatus : 502, undefined, wireCode);
            };
            // Only collect an already-rejected HTTP response, never time model generation.
            const errorTimer = setTimeout(report, 2000);
            timers.set('http-error', errorTimer);
            response.on('data', (chunk: Buffer) => { size += chunk.length; responseBytes += chunk.length; if (size <= 65536) chunks.push(chunk); else report(); });
            response.once('end', report); response.once('error', report); response.once('aborted', report); return;
          }
          phase = 'body';
          const type = String(response.headers['content-type'] ?? 'application/json');
          streaming = /^text\/event-stream(?:;|$)/i.test(type);
          emitActivity('streaming');
          const buffered: Buffer[] = [];
          const sseDecoder = new StringDecoder('utf8');
          let sseTail = '';
          let streamUsage: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined;
          const inspectSseLine = (line: string) => {
            if (!line.startsWith('data:') || !line.includes('"usage"')) return;
            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') return;
            try {
              const parsed = JSON.parse(raw);
              const extracted = extractUsageNumbers(parsed?.usage);
              if (extracted) streamUsage = extracted;
            } catch { /* ignore partial or non-JSON SSE lines */ }
          };
          timer('chunk', chunkMs, 'LV_MODEL_CHUNK_TIMEOUT');
          if (streaming && !compacting) res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
          let attemptBytes = 0;
          response.on('data', (chunk: Buffer) => {
            if (finished || currentAttempt !== attempt) return;
            responseBytes += chunk.length; timer('chunk', chunkMs, 'LV_MODEL_CHUNK_TIMEOUT');
            if (!streaming || compacting) {
              attemptBytes += chunk.length;
              if (attemptBytes > 32 * 1024 * 1024) { fail('LV_MODEL_RESPONSE_SIZE', '모델 응답 크기 제한을 초과했습니다.'); response.destroy(); return; }
              buffered.push(chunk);
            } else if (this.options?.onActivity) {
              const text = sseTail + sseDecoder.write(chunk);
              const lines = text.split(/\r?\n/);
              sseTail = lines.pop() ?? '';
              if (sseTail.length > 65536) sseTail = sseTail.slice(-16384);
              for (const line of lines) inspectSseLine(line);
            }
          });
          response.once('aborted', () => { if (currentAttempt === attempt) fail('LV_MODEL_UPSTREAM_RESET', '사내 모델이 응답을 끝내기 전에 연결을 종료했습니다.'); });
          response.once('error', error => { if (currentAttempt === attempt) fail('LV_MODEL_UPSTREAM_RESET', '사내 모델 응답 연결이 끊겼습니다.', 502, error); });
          response.once('end', () => {
            if (finished || currentAttempt !== attempt) return;
            if (streaming && !compacting) {
              const finalText = sseTail + sseDecoder.end();
              if (finalText) {
                for (const line of finalText.split(/\r?\n/)) inspectSseLine(line);
              }
            }
            if (compacting) {
              const result = summaryOutcome(Buffer.concat(buffered), streaming);
              if (result === 'length' && attempt === 1 && (policy?.retryOnLength ?? true) && !abort.signal.aborted) {
                previousUsage = summaryUsage(Buffer.concat(buffered), streaming);
                this.diagnostic?.({ schemaVersion: 1, recordedAt: new Date().toISOString(), code: 'NED_COMPACTION_RETRY', phase: 'body',
                  elapsedMs: Date.now() - started, requestBytes, responseBytes, streaming, attempts: attempt });
                const old = timers.get('chunk'); if (old) clearTimeout(old); timers.delete('chunk');
                phase = 'headers';
                emitActivity('waiting');
                const retryBody = summaryRequest(original, summaryLimit, true, withoutThinking);
                retryBody.model = upstreamModel.id;
                dispatch(retryBody); return;
              }
              if (result !== 'complete') {
                fail(result === 'length' ? 'NED_COMPACTION_OUTPUT_LIMIT' : 'NED_COMPACTION_INCOMPLETE', result === 'length'
                  ? '요약 출력 한도를 초과했습니다. 기존 대화는 유지합니다. 모델 limit.output과 서버 출력 한도·thinking 지원을 확인하고 요약을 다시 요청하세요.'
                  : '완전한 요약을 확인하지 못했습니다. 기존 대화는 유지하며 잘린 결과나 도구 호출은 적용하지 않습니다.', 422); return;
              }
            }
            const completedUsage = !streaming || compacting
              ? extractUsageNumbers(summaryUsage(Buffer.concat(buffered), streaming))
              : streamUsage;
            finished = true; cleanup();
            emitActivity('completed', completedUsage);
            if (streaming && compacting) res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(withSummaryUsage(Buffer.concat(buffered), true, previousUsage));
            else if (streaming) res.end();
            else res.writeHead(200, { 'Content-Type': type }).end(compacting ? withSummaryUsage(Buffer.concat(buffered), false, previousUsage) : Buffer.concat(buffered));
          });
          if (streaming && !compacting) response.pipe(res, { end: false });
        });
        upstream.on('socket', socket => socket.setKeepAlive(true, 60000));
        upstream.once('error', error => { if (currentAttempt === attempt) fail('LV_MODEL_CONNECTION', '사내 모델에 연결하지 못했습니다.', 502, error); });
        upstream.end(bytes);
        };
        dispatch(body);
      } catch (error) { if (!res.destroyed) fail('LV_MODEL_CONNECTION', '사내 모델 요청을 완료하지 못했습니다.', 502, error); else { finished = true; cleanup(); } }
    });
    this.server.requestTimeout = 0;
    await new Promise<void>((resolve, reject) => { this.server!.once('error', reject); this.server!.listen(0, '127.0.0.1', resolve); });
    const address = this.server.address(); if (!address || typeof address === 'string') throw new Error('모델 중계 포트 할당 실패');
    this.baseUrl = `http://127.0.0.1:${address.port}/v1`;
  }
  async close() {
    for (const request of this.requests) request.abort(); this.server?.closeAllConnections();
    await new Promise<void>(resolve => { if (!this.server?.listening) resolve(); else this.server.close(() => resolve()); });
  }
}
