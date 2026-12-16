export interface BufferCheckRequest {
  before: string;
  missing?: boolean;
}

export interface BufferCheckResult {
  matches: boolean;
  attempts: number;
  skipped?: boolean;
  editorLength?: number;
  diskLength?: number;
  diskHasBom?: boolean;
  diskHasStandaloneCr?: boolean;
}

export interface AcpBufferCheckContext {
  hasSession: boolean;
  hasAcp: boolean;
  canRead: boolean;
  externalAcp: boolean;
}

/**
 * Matches Zed's text loading normalization (`crates/file_content` BOM removal +
 * `crates/text` `LINE_SEPARATORS_REGEX` `\\r\\n|\\r` -> `\\n`) so clean saved
 * files with UTF-8 BOM or standalone CR are not falsely flagged as dirty.
 */
export function normalizeBufferText(text: string): string {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return withoutBom.replace(/\r\n|\r/g, '\n');
}

export function buffersMatch(editorContent: string, diskContent: string): boolean {
  return normalizeBufferText(editorContent) === normalizeBufferText(diskContent);
}

const DEFAULT_RETRY_DELAYS_MS = [120, 250, 400] as const;

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('Aborted')); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isNonRecoverableBufferError(error: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error?.name === 'AbortError') return true;
  if (error?.code === -32601 || error?.code === -32602) return true;
  const message = typeof error?.message === 'string' ? error.message : '';
  return /\b(?:utf-?8|encoding|binary|invalid params|method not found|permission denied|access denied)\b|바이너리|인코딩/i.test(message);
}

/**
 * Verifies Zed's current in-memory buffer against the on-disk text.
 * Retries briefly on mismatch (Zed BufferStore file-watcher reload lag) and on
 * transient RPC/IO failures within the same bounded retry budget.
 */
export async function verifyEditorBuffer(
  readTextFile: () => Promise<{ content?: unknown }>,
  params: BufferCheckRequest,
  options: { retryDelaysMs?: readonly number[]; signal?: AbortSignal } = {},
): Promise<BufferCheckResult> {
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const disk = params.before;
  const diskHasBom = disk.startsWith('\uFEFF');
  const diskHasStandaloneCr = /\r(?!\n)/.test(disk);
  let lastEditorLength: number | undefined;
  let lastError: unknown;
  let attempts = 0;

  for (let i = 0; i <= delays.length; i++) {
    attempts++;
    try {
      const result = await readTextFile();
      lastError = undefined;
      if (typeof result?.content === 'string') {
        lastEditorLength = result.content.length;
        if (buffersMatch(result.content, disk)) {
          return { matches: true, attempts };
        }
      } else {
        lastEditorLength = undefined;
      }
    } catch (error: any) {
      // ACP resource_not_found is acceptable only for a proposed new file.
      if (params.missing && error?.code === -32002) {
        return { matches: true, attempts };
      }
      lastError = error;
      if (isNonRecoverableBufferError(error, options.signal) || i >= delays.length) {
        throw new Error('편집기 버퍼 확인 실패. 파일을 저장한 뒤 다시 요청하세요.');
      }
    }

    if (i < delays.length) {
      await waitWithSignal(delays[i], options.signal);
    }
  }

  if (lastError) {
    throw new Error('편집기 버퍼 확인 실패. 파일을 저장한 뒤 다시 요청하세요.');
  }

  return {
    matches: false,
    attempts,
    editorLength: lastEditorLength,
    diskLength: disk.length,
    diskHasBom,
    diskHasStandaloneCr,
  };
}

/**
 * Resolves an ACP `checkBuffer` request.
 * External ACP hosts launched via `ned acp` (e.g., Orca Native Chat) may not
 * expose editor buffers (`clientCapabilities.fs.readTextFile !== true`), in
 * which case there is no unsaved editor buffer to protect and the check passes.
 * Editor clients that advertise `fs.readTextFile: true` (e.g., Zed) still go
 * through full `verifyEditorBuffer` protection.
 */
export async function runAcpBufferCheck(
  context: AcpBufferCheckContext,
  readTextFile: () => Promise<{ content?: unknown }>,
  params: BufferCheckRequest,
  options?: { retryDelaysMs?: readonly number[]; signal?: AbortSignal },
): Promise<BufferCheckResult> {
  if (!context.hasSession || !context.hasAcp) {
    throw new Error('Editor buffer check unavailable');
  }
  if (!context.canRead) {
    if (context.externalAcp) {
      return { matches: true, attempts: 0, skipped: true };
    }
    throw new Error('Editor buffer check unavailable');
  }
  return verifyEditorBuffer(readTextFile, params, options);
}
