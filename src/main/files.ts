import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  realpath,
  lstat,
  readFile,
  readdir,
  writeFile,
  rename,
  unlink,
  link,
  mkdir,
} from "node:fs/promises";
import type { Proposal } from "../shared/contracts";
const MAX_FILE = 2 * 1024 * 1024;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const proposalResultHash = (proposal: Pick<Proposal, "operation" | "after">) =>
  proposal.operation === "delete" ? `missing:${hash("")}` : `file:${hash(proposal.after)}`;
const protectedParts = new Set([".git", ".opencode", ".zed", ".ned", ".vscode", "node_modules"]);
export class ProjectFiles {
  constructor(readonly root: string) {}
  async resolve(relative: string, writing = false, options?: { allowMissing?: boolean }): Promise<string> {
    if (
      !relative ||
      path.isAbsolute(relative) ||
      relative.includes("\0") ||
      relative.includes(":") ||
      relative.includes("\\")
    )
      throw new Error("프로젝트 내부의 상대 경로만 허용합니다.");
    const parts = relative.split("/");
    if (
      parts.some(
        (p) =>
          !p ||
          p === ".." ||
          p === "." ||
          /[. ]$/.test(p) ||
          /[\x00-\x1f<>"|?*]/.test(p) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
      )
    )
      throw new Error("허용되지 않는 경로입니다.");
    if (
      writing &&
      (parts.some((p) => protectedParts.has(p.toLowerCase())) ||
        /^(opencode\.jsonc?|\.mcp\.json)$/i.test(parts.at(-1)!))
    )
      throw new Error("실행 설정과 내부 관리 파일의 수정은 차단됩니다.");
    const allowMissing = writing || options?.allowMissing === true;
    const root = await realpath(this.root);
    let cursor = root;
    for (let i = 0; i < parts.length; i++) {
      cursor = path.join(cursor, parts[i]);
      const stat = await lstat(cursor).catch((e: NodeJS.ErrnoException) => {
        if (allowMissing && e.code === "ENOENT") return undefined;
        throw e;
      });
      if (stat?.isSymbolicLink())
        throw new Error(
          "심볼릭 링크·junction을 통한 경로는 허용하지 않습니다.",
        );
      if (stat) {
        const rel = path.relative(root, await realpath(cursor));
        if (rel.startsWith("..") || path.isAbsolute(rel))
          throw new Error("프로젝트 범위를 벗어났습니다.");
      }
    }
    return cursor;
  }
  async read(relative: string) {
    const file = await this.resolve(relative);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE)
      throw new Error("2 MiB 이하의 일반 텍스트 파일만 읽을 수 있습니다.");
    const bytes = await readFile(file);
    if (bytes.includes(0))
      throw new Error("바이너리 파일은 지원하지 않습니다.");
    return bytes.toString("utf8");
  }
  async readWithEncoding(relative: string): Promise<{ text: string; encoding: "utf8" | "utf8-bom" | "cp949" | "non-utf8" }> {
    const file = await this.resolve(relative);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE)
      throw new Error("2 MiB 이하의 일반 텍스트 파일만 읽을 수 있습니다.");
    const bytes = await readFile(file);
    if (bytes.includes(0))
      throw new Error("바이너리 파일은 지원하지 않습니다.");
    const utf8 = bytes.toString("utf8");
    if (bytes.equals(Buffer.from(utf8, "utf8"))) {
      const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      return { text: utf8, encoding: hasBom ? "utf8-bom" : "utf8" };
    }
    try {
      const decoded = new TextDecoder("euc-kr", { fatal: true }).decode(bytes);
      return { text: decoded, encoding: "cp949" };
    } catch {
      return { text: utf8, encoding: "non-utf8" };
    }
  }
  async list() { return (await this.inventory()).paths; }

  async inventory() {
    const files: string[] = [];
    let complete = true;
    const visit = async (relative: string, depth: number) => {
      if (depth > 12) { complete = false; return; }
      for (const entry of await readdir(path.join(this.root, relative), {
        withFileTypes: true,
      })) {
        if (
          entry.isSymbolicLink() ||
          protectedParts.has(entry.name.toLowerCase()) ||
          ["dist", "build", ".venv", "vendor"].includes(entry.name.toLowerCase())
        )
          continue;
        const next = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await visit(next, depth + 1);
        else if (entry.isFile()) {
          if (files.length === 4000) { complete = false; return; }
          files.push(next);
        }
        if (files.length === 4000 && !complete) return;
      }
    };
    await visit("", 0);
    return { paths: files.sort(), complete };
  }
  async createGeneratedFile(relative: string, bytes: Buffer, signal?: AbortSignal) {
    if (!bytes.length || bytes.length > 64 * 1024 * 1024) throw new Error('생성 파일 크기가 허용 범위를 벗어났습니다.');
    signal?.throwIfAborted();
    const target = await this.resolve(relative, true);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await this.resolve(relative, true);
    const temp = path.join(path.dirname(target), `.ned-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
      await this.resolve(relative, true);
      signal?.throwIfAborted();
      await link(temp, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('대상 파일이 이미 있습니다. 기존 파일을 보존했으니 새 출력 경로를 지정하세요.');
      throw error;
    } finally {
      await unlink(temp).catch(() => {});
    }
  }

  async readStrictUtf8(relative: string) {
    const file = await this.resolve(relative);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE)
      throw new Error("2 MiB 이하의 일반 텍스트 파일만 읽을 수 있습니다.");
    const bytes = await readFile(file);
    if (bytes.includes(0))
      throw new Error("바이너리 파일은 지원하지 않습니다.");
    const text = bytes.toString("utf8");
    if (!bytes.equals(Buffer.from(text, "utf8")))
      throw new Error("UTF-8 텍스트 파일만 수정할 수 있습니다. 파일 인코딩(예: CP949/EUC-KR)을 UTF-8로 변환·저장한 뒤 다시 요청하세요.");
    return text;
  }
  private assertNoNewCorruption(before: string, after: string) {
    const countReplacement = (s: string) => {
      let n = 0;
      for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0xfffd) n++;
      return n;
    };
    if (countReplacement(after) > countReplacement(before)) {
      throw new Error("손상된 문자(UTF-8 치환 문자 U+FFFD)가 새로 유입되어 파일 수정을 중단했습니다. 인코딩과 원본 한글 문자열을 확인하세요.");
    }
  }
  async propose(
    callId: string,
    relative: string,
    after: string,
  ): Promise<Proposal> {
    if (Buffer.byteLength(after) > MAX_FILE || after.includes("\0"))
      throw new Error("텍스트 변경 크기 제한을 초과했습니다.");
    await this.resolve(relative, true);
    const before = await this.readStrictUtf8(relative).catch(
      (e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return "";
        throw e;
      },
    );
    this.assertNoNewCorruption(before, after);
    const exists = await lstat(await this.resolve(relative, true)).then(
      () => true,
      () => false,
    );
    return {
      id: randomUUID(),
      callId,
      path: relative,
      before,
      after,
      baseHash: `${exists ? "file" : "missing"}:${hash(before)}`,
      status: "pending",
    };
  }
  async apply(proposal: Proposal, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (proposal.status !== "pending")
      throw new Error("유효한 대기 중 제안이 아닙니다.");
    const fresh = await this.propose(
      proposal.callId,
      proposal.path,
      proposal.after,
    );
    if (fresh.baseHash !== proposal.baseHash) {
      proposal.status = "conflict";
      proposal.result =
        "외부 변경을 발견했습니다. 새 제안을 만든 뒤 다시 승인해야 합니다.";
      throw new Error(proposal.result);
    }
    const target = await this.resolve(proposal.path, true);
    signal?.throwIfAborted();
    if (proposal.operation === "delete") {
      const held = path.join(path.dirname(target), `.ned-delete-${randomUUID()}.tmp`);
      let captured = false;
      try {
        await this.resolve(proposal.path, true);
        signal?.throwIfAborted();
        // Capture the directory entry atomically, then verify the captured bytes.
        // A concurrent replacement is restored without overwriting a new file.
        await rename(target, held); captured = true;
        await this.resolve(proposal.path, true);
        const stat = await lstat(held);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE ||
          !(await readFile(held)).equals(Buffer.from(proposal.before, "utf8"))) {
          proposal.status = "conflict";
          throw new Error("승인 후 외부 변경을 발견해 삭제를 중단했습니다.");
        }
        signal?.throwIfAborted();
        await unlink(held); captured = false;
        const exists = await lstat(target).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return false;
          throw error;
        });
        if (exists) throw new Error("원래 파일은 삭제됐지만 같은 경로에 새 파일이 생겼습니다. 자동 재삭제하지 말고 확인하세요.");
        proposal.status = "applied";
        proposal.result = `삭제 확인 · 원본 SHA-256 ${hash(proposal.before)}`;
        return proposal.result;
      } catch (error) {
        if (captured) {
          try { await link(held, target); await unlink(held); }
          catch { throw new Error(`삭제를 완료하지 못했습니다. 원래 항목을 ${path.basename(held)}에 보존했습니다. 새 파일을 덮어쓰지 않았습니다.`); }
        }
        throw error;
      }
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await this.resolve(proposal.path, true);
    const temp = path.join(
      path.dirname(target),
      `.ned-${randomUUID()}.tmp`,
    );
    try {
      const mode = await lstat(target).then(
        (s) => s.mode,
        () => 0o600,
      );
      await writeFile(temp, proposal.after, { mode, flag: "wx" });
      const check = await this.propose(
        proposal.callId,
        proposal.path,
        proposal.after,
      );
      if (check.baseHash !== proposal.baseHash) {
        proposal.status = "conflict";
        throw new Error("승인 후 외부 변경으로 적용을 중단했습니다.");
      }
      await this.resolve(proposal.path, true);
      signal?.throwIfAborted();
      await rename(temp, target);
      const actual = await this.read(proposal.path);
      if (actual !== proposal.after)
        throw new Error("기록 후 실제 파일 내용이 다릅니다.");
      proposal.status = "applied";
      proposal.result = `저장 확인 · SHA-256 ${hash(actual)}`;
      return proposal.result;
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
  async proposeDelete(callId: string, relative: string): Promise<Proposal> {
    const proposal = await this.propose(callId, relative, "");
    if (!proposal.baseHash.startsWith("file:")) throw new Error("삭제할 파일이 없습니다.");
    const bytes = await readFile(await this.resolve(relative, true));
    if (!bytes.equals(Buffer.from(proposal.before, "utf8"))) throw new Error("UTF-8 텍스트 파일만 삭제할 수 있습니다. 외부 변경 여부도 확인하세요.");
    return { ...proposal, operation: "delete" };
  }
  async proposePatch(
    callId: string,
    relative: string,
    edits: TextPatchEdit[],
  ): Promise<{ proposal: Proposal; replacements: number }> {
    await this.resolve(relative, true);
    const before = await this.readStrictUtf8(relative);
    const { after, replacements } = applyTextEdits(before, edits);
    this.assertNoNewCorruption(before, after);
    if (Buffer.byteLength(after) > MAX_FILE || after.includes("\0"))
      throw new Error("텍스트 변경 크기 제한을 초과했습니다.");
    return {
      replacements,
      proposal: {
        id: randomUUID(),
        callId,
        path: relative,
        before,
        after,
        baseHash: `file:${hash(before)}`,
        status: "pending",
      },
    };
  }
  async applyBatch(
    proposals: Proposal[],
    options: {
      snapshot?: (proposal: Proposal) => Promise<void>;
      validate?: (proposal: Proposal) => Promise<void>;
      signal?: AbortSignal;
      journal?: BatchJournalOptions;
      reserve?: (paths: string[]) => () => void;
    } = {},
  ): Promise<void> {
    const applied: Proposal[] = [];
    let applying: Proposal | undefined;
    const journalPath = options.journal
      ? path.join(options.journal.dir, `${options.journal.batchId ?? randomUUID()}.json`)
      : undefined;
    const journalRecord: BatchJournalRecord | undefined = options.journal
      ? {
          schemaVersion: 1,
          id: options.journal.batchId ?? path.basename(journalPath!, ".json"),
          operation: options.journal.operation,
          project: this.root,
          ...(options.journal.session ? { session: options.journal.session } : {}),
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          status: "in_progress",
          entries: proposals.map((proposal) => ({
            path: proposal.path,
            operation: proposal.operation === "delete" ? "delete" : "write",
            snapshotId: proposal.id,
            baseHash: proposal.baseHash,
            afterHash: proposalResultHash(proposal),
            applied: false,
          })),
        }
      : undefined;
    const writeJournal = async () => {
      if (!journalPath || !journalRecord) return;
      journalRecord.updatedAt = new Date().toISOString();
      await writeAtomicJsonFile(journalPath, journalRecord);
    };
    const clearJournal = async () => {
      if (!journalPath) return;
      await unlink(journalPath).catch(() => {});
    };

    options.signal?.throwIfAborted();
    const release = options.reserve?.(proposals.map(proposal => proposal.path));
    try {
      await writeJournal();
      for (let idx = 0; idx < proposals.length; idx++) {
        const proposal = proposals[idx];
        options.signal?.throwIfAborted();
        await options.validate?.(proposal);
        await options.snapshot?.(proposal);
        applying = proposal;
        await this.apply(proposal, options.signal);
        applied.push(proposal);
        applying = undefined;
        if (journalRecord) {
          journalRecord.entries[idx].applied = true;
          await writeJournal().catch(() => {});
        }
      }
      await clearJournal();
    } catch (error) {
      const rollbackFailures: string[] = [];
      if (applying) {
        const current = await this.propose("batch-rollback", applying.path, "").catch(() => undefined);
        if (current?.baseHash === proposalResultHash(applying) && current.baseHash !== applying.baseHash) applied.push(applying);
        else if (current?.baseHash !== applying.baseHash) rollbackFailures.push(`${applying.path} (snapshot ${applying.id})`);
      }
      for (let i = applied.length - 1; i >= 0; i--) {
        const done = applied[i];
        try {
          const expected = proposalResultHash(done);
          const revert = done.operation === "delete" || done.baseHash.startsWith("file:")
            ? await this.propose(randomUUID(), done.path, done.before)
            : await this.proposeDelete(randomUUID(), done.path);
          if (revert.baseHash !== expected) throw new Error("적용 후 다른 변경을 발견해 복구를 보류했습니다.");
          await this.apply(revert);
          if (journalRecord) {
            const match = journalRecord.entries.find((e) => e.snapshotId === done.id);
            if (match) match.reverted = true;
          }
        } catch {
          rollbackFailures.push(`${done.path} (snapshot ${done.id})`);
        }
      }
      const baseMsg = error instanceof Error ? error.message : String(error);
      if (rollbackFailures.length > 0) {
        if (journalRecord) {
          journalRecord.status = "rollback_failed";
          journalRecord.error = baseMsg.slice(0, 500);
          await writeJournal().catch(() => {});
        }
        throw new Error(
          `다중 파일 적용 중 오류가 발생했고 일부 파일 복구에 실패했습니다(${rollbackFailures.join(", ")}). 스냅샷을 확인하세요. 원인: ${baseMsg}`,
        );
      }
      await clearJournal();
      if (applied.length === 0) throw error;
      throw new Error(
        `다중 파일 적용 중 오류가 발생해 먼저 반영한 ${applied.length}개 파일을 원래 상태로 복구했습니다. 원인: ${baseMsg}`,
      );
    } finally {
      release?.();
    }
  }
}

export interface BatchJournalOptions {
  dir: string;
  operation: string;
  session?: string;
  batchId?: string;
}

export interface BatchJournalEntry {
  path: string;
  operation: "write" | "delete";
  snapshotId: string;
  baseHash: string;
  afterHash?: string;
  applied: boolean;
  reverted?: boolean;
}

export interface BatchJournalRecord {
  schemaVersion: 1;
  id: string;
  operation: string;
  project: string;
  session?: string;
  startedAt: string;
  updatedAt: string;
  status: "in_progress" | "committed" | "rolled_back" | "rollback_failed";
  entries: BatchJournalEntry[];
  error?: string;
}

async function writeAtomicJsonFile(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function inspectIncompleteBatchJournals(journalDir: string, project?: string): Promise<BatchJournalRecord[]> {
  const entries = await readdir(journalDir, { withFileTypes: true }).catch(() => []);
  const incomplete: BatchJournalRecord[] = [];
  for (const entry of entries) {
    if (incomplete.length >= 64) break;
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".json")) continue;
    try {
      const full = path.join(journalDir, entry.name);
      const st = await lstat(full);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 1024 * 1024) continue;
      const parsed = JSON.parse(await readFile(full, "utf8")) as BatchJournalRecord;
      if (
        parsed?.schemaVersion === 1 &&
        parsed.id === path.basename(entry.name, ".json") &&
        (!project || parsed.project === project) &&
        typeof parsed.startedAt === "string" &&
        typeof parsed.operation === "string" &&
        typeof parsed.project === "string" &&
        Array.isArray(parsed.entries) &&
        (parsed.status === "in_progress" || parsed.status === "rollback_failed")
      ) {
        incomplete.push(parsed);
      }
    } catch { /* Ignore corrupt or transient journal files without modifying them. */ }
  }
  return incomplete.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CONTENT_HASH = /^(file|missing):[0-9a-f]{64}$/;
type RecoveryState = "original" | "applied" | "conflict" | "unavailable";

async function recoverySnapshot(snapshotDir: string, session: string | undefined, entry: BatchJournalEntry): Promise<Proposal | undefined> {
  if (!session || !/^[a-zA-Z0-9_-]{1,128}$/.test(session) || !UUID.test(entry.snapshotId)) return;
  const relative = session + "/" + entry.snapshotId + ".json";
  try {
    const file = await new ProjectFiles(snapshotDir).resolve(relative);
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_FILE * 14) return;
    const record = JSON.parse(await readFile(file, "utf8")) as Proposal;
    if (record.id !== entry.snapshotId || record.path !== entry.path || record.baseHash !== entry.baseHash ||
        (record.operation ?? "write") !== entry.operation || typeof record.before !== "string" || typeof record.after !== "string" ||
        entry.baseHash.split(":")[1] !== hash(record.before) ||
        (entry.afterHash && entry.afterHash !== proposalResultHash(record))) return;
    return record;
  } catch {
    return undefined;
  }
}

export async function inspectBatchRecovery(batch: BatchJournalRecord, files: ProjectFiles, snapshotDir: string, plan = false) {
  if (batch.project !== files.root) throw new Error("현재 프로젝트의 복구 작업만 확인할 수 있습니다.");
  const entries: Array<{ path: string; operation: BatchJournalEntry["operation"]; snapshotId: string; state: RecoveryState; proposal?: Proposal }> = [];
  for (const entry of batch.entries) {
    const result = { path: entry?.path, operation: entry?.operation, snapshotId: entry?.snapshotId };
    if (typeof result.path !== "string" || !CONTENT_HASH.test(entry?.baseHash)) {
      entries.push({ ...result, state: "unavailable" });
      continue;
    }
    try {
      const current = await files.propose("batch-recovery", entry.path, "");
      if (current.baseHash === entry.baseHash) {
        entries.push({ ...result, state: "original" });
        continue;
      }
      const snapshot = await recoverySnapshot(snapshotDir, batch.session, entry);
      const expected = entry.afterHash ?? (snapshot && proposalResultHash(snapshot));
      if (!expected) {
        entries.push({ ...result, state: "unavailable" });
        continue;
      }
      if (current.baseHash !== expected) {
        entries.push({ ...result, state: "conflict" });
        continue;
      }
      if (!snapshot) {
        entries.push({ ...result, state: "unavailable" });
        continue;
      }
      if (!plan) {
        entries.push({ ...result, state: "applied" });
        continue;
      }
      const proposal = entry.baseHash.startsWith("missing:")
        ? await files.proposeDelete("batch-recovery", entry.path)
        : await files.propose("batch-recovery", entry.path, snapshot.before);
      entries.push(proposal.baseHash === expected
        ? { ...result, state: "applied", proposal }
        : { ...result, state: "conflict" });
    } catch {
      entries.push({ ...result, state: "unavailable" });
    }
  }
  return entries;
}

export interface TextPatchEdit {
  oldText: string;
  newText: string;
  startLine?: number;
  endLine?: number;
  replaceAll?: boolean;
}

export interface NumberedReadOptions {
  offset?: number;
  limit?: number;
  lineNumbers?: boolean;
  maxChars?: number;
}

/** Match a project-relative POSIX path against a glob pattern (*, **, ?, {a,b}).
 * Patterns without '/' match either the full path or the basename (e.g. '*.ts'). */
export function matchGlob(filePath: string, rawPattern: string): boolean {
  const normalizedPath = filePath.replaceAll("\\", "/").replace(/^\/+/, "");
  const pattern = rawPattern.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (!pattern) return true;
  if (pattern.length > 512) return false;
  const matchSingle = (target: string, glob: string): boolean => {
    // Expand one level of {a,b,c} brace groups safely.
    const braceStart = glob.indexOf("{");
    if (braceStart >= 0) {
      const braceEnd = glob.indexOf("}", braceStart + 1);
      if (braceEnd > braceStart) {
        const prefix = glob.slice(0, braceStart);
        const suffix = glob.slice(braceEnd + 1);
        const alts = glob.slice(braceStart + 1, braceEnd).split(",").slice(0, 32);
        return alts.some((alt) => matchSingle(target, prefix + alt + suffix));
      }
    }
    let re = "^";
    for (let i = 0; i < glob.length; i++) {
      const ch = glob[i];
      if (ch === "*") {
        if (glob[i + 1] === "*") {
          while (glob[i + 1] === "*") i++;
          if (glob[i + 1] === "/") {
            i++;
            re += "(?:.*/)?";
          } else {
            re += ".*";
          }
        } else {
          re += "[^/]*";
        }
      } else if (ch === "?") {
        re += "[^/]";
      } else if (/[.+^$()|[\]\\{}]/.test(ch)) {
        re += "\\" + ch;
      } else {
        re += ch;
      }
    }
    re += "$";
    return new RegExp(re).test(target);
  };
  if (matchSingle(normalizedPath, pattern)) return true;
  if (!pattern.includes("/")) {
    const base = normalizedPath.includes("/")
      ? normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1)
      : normalizedPath;
    return matchSingle(base, pattern);
  }
  return false;
}

/** Format a project text file with optional 1-indexed line numbers, offset/limit slicing, and safe char budget. */
export function formatNumberedRead(
  text: string,
  options: NumberedReadOptions = {},
): string {
  const normalized = text.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");
  // Drop trailing empty sentinel produced by a terminating newline so line counts match editors.
  const hasTrailingNewline = allLines.length > 1 && allLines[allLines.length - 1] === "";
  const totalLines = hasTrailingNewline ? allLines.length - 1 : allLines.length;
  const lineNumbers = options.lineNumbers !== false;
  const explicitSlice = options.offset !== undefined || options.limit !== undefined;
  const offset = Math.max(1, options.offset ?? 1);
  const limit = Math.min(2000, Math.max(1, options.limit ?? 500));
  const maxChars = options.maxChars ?? (explicitSlice ? 256_000 : 64_000);

  if (totalLines === 0 || (totalLines === 1 && allLines[0] === "")) {
    return lineNumbers ? "1: " : "";
  }
  if (offset > totalLines) {
    return `[빈 범위 · 파일 총 ${totalLines}줄 (요청 시작 줄: ${offset})]`;
  }

  const endLine = Math.min(totalLines, offset + limit - 1);
  const out: string[] = [];
  let chars = 0;
  let shownEnd = offset - 1;
  let charTruncated = false;

  for (let lineNo = offset; lineNo <= endLine; lineNo++) {
    const rawLine = allLines[lineNo - 1];
    const formatted = lineNumbers ? `${lineNo}: ${rawLine}` : rawLine;
    if (out.length > 0 && chars + formatted.length + 1 > maxChars) {
      charTruncated = true;
      break;
    }
    if (out.length === 0 && formatted.length > maxChars) {
      out.push(formatted.slice(0, maxChars) + "… [줄 길이 초과로 생략]");
      shownEnd = lineNo;
      charTruncated = true;
      break;
    }
    out.push(formatted);
    chars += formatted.length + 1;
    shownEnd = lineNo;
  }

  const body = out.join("\n");
  const isPartial = offset > 1 || shownEnd < totalLines || charTruncated;
  if (!isPartial) return body;
  const nextHint =
    shownEnd < totalLines
      ? ` · 이어서 읽으려면 offset=${shownEnd + 1}, limit=${limit} 지정`
      : "";
  return `${body}\n\n[표시: ${offset}~${shownEnd}줄 / 총 ${totalLines}줄${charTruncated ? " (출력 크기 상한 도달)" : ""}${nextHint}]`;
}

function lineOffsets(text: string): number[] {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") offsets.push(i + 1);
  }
  return offsets;
}

function findOccurrences(haystack: string, needle: string): number[] {
  const hits: number[] = [];
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, cursor);
    if (index < 0) break;
    hits.push(index);
    cursor = index + needle.length;
  }
  return hits;
}

interface LineSpanMatch {
  start: number;
  end: number;
  indentDelta?: string;
  indentRemove?: number;
}

function splitLinesWithSpans(text: string): Array<{ raw: string; content: string; start: number; end: number }> {
  const result: Array<{ raw: string; content: string; start: number; end: number }> = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === "\n") {
      const raw = text.slice(start, i);
      const hasCr = raw.endsWith("\r");
      const content = hasCr ? raw.slice(0, -1) : raw;
      result.push({ raw, content, start, end: hasCr ? i - 1 : i });
      start = i + 1;
    }
  }
  return result;
}

function stripTrailingSpaces(line: string): string {
  return line.replace(/[ \t]+$/, "");
}

function leadingWhitespace(line: string): string {
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : "";
}

function findTrailingTrimmedLineMatches(slice: string, oldText: string): LineSpanMatch[] {
  const needleLines = oldText.replace(/\r\n/g, "\n").split("\n");
  const hayLines = splitLinesWithSpans(slice);
  if (needleLines.length === 0 || needleLines.length > hayLines.length) return [];
  const trimmedNeedle = needleLines.map(stripTrailingSpaces);
  const matches: LineSpanMatch[] = [];
  for (let i = 0; i <= hayLines.length - needleLines.length; i++) {
    let ok = true;
    for (let j = 0; j < needleLines.length; j++) {
      if (stripTrailingSpaces(hayLines[i + j].content) !== trimmedNeedle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push({
        start: hayLines[i].start,
        end: hayLines[i + needleLines.length - 1].end,
      });
      i += needleLines.length - 1;
    }
  }
  return matches;
}

function findIndentShiftedLineMatches(slice: string, oldText: string): LineSpanMatch[] {
  const needleLines = oldText.replace(/\r\n/g, "\n").split("\n");
  const hayLines = splitLinesWithSpans(slice);
  if (needleLines.length === 0 || needleLines.length > hayLines.length) return [];
  // Require at least one non-empty line so blank-only edits never match blindly.
  if (!needleLines.some((line) => line.trim().length > 0)) return [];
  const matches: LineSpanMatch[] = [];
  for (let i = 0; i <= hayLines.length - needleLines.length; i++) {
    let ok = true;
    let deltaPrefix: string | undefined;
    let removePrefixLen: number | undefined;
    for (let j = 0; j < needleLines.length; j++) {
      const nLine = stripTrailingSpaces(needleLines[j]);
      const hLine = stripTrailingSpaces(hayLines[i + j].content);
      if (nLine.trim() !== hLine.trim()) {
        ok = false;
        break;
      }
      if (nLine.trim().length === 0) continue;
      const nIndent = leadingWhitespace(nLine);
      const hIndent = leadingWhitespace(hLine);
      if (hIndent.startsWith(nIndent)) {
        const added = hIndent.slice(nIndent.length);
        if (removePrefixLen !== undefined && removePrefixLen > 0) { ok = false; break; }
        if (deltaPrefix === undefined) deltaPrefix = added;
        else if (deltaPrefix !== added) { ok = false; break; }
      } else if (nIndent.startsWith(hIndent)) {
        const removed = nIndent.length - hIndent.length;
        if (deltaPrefix !== undefined && deltaPrefix.length > 0) { ok = false; break; }
        if (removePrefixLen === undefined) removePrefixLen = removed;
        else if (removePrefixLen !== removed) { ok = false; break; }
      } else {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push({
        start: hayLines[i].start,
        end: hayLines[i + needleLines.length - 1].end,
        ...(deltaPrefix ? { indentDelta: deltaPrefix } : {}),
        ...(removePrefixLen ? { indentRemove: removePrefixLen } : {}),
      });
      i += needleLines.length - 1;
    }
  }
  return matches;
}

function adjustReplacementIndent(
  newText: string,
  match: LineSpanMatch,
  normalizeEol: (value: string) => string,
): string {
  const lines = newText.replace(/\r\n/g, "\n").split("\n");
  const adjusted = lines.map((line) => {
    if (!line.trim()) return line;
    if (match.indentDelta) return match.indentDelta + line;
    if (match.indentRemove) {
      const ws = leadingWhitespace(line);
      return line.slice(Math.min(ws.length, match.indentRemove));
    }
    return line;
  });
  return normalizeEol(adjusted.join("\n"));
}

export function applyTextEdits(
  before: string,
  edits: TextPatchEdit[],
): { after: string; replacements: number } {
  if (!Array.isArray(edits) || edits.length === 0)
    throw new Error("적용할 부분 편집 항목이 최소 1개 이상 필요합니다.");
  const usesCrlf = before.includes("\r\n");
  const normalizeEol = (value: string) =>
    usesCrlf
      ? value.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n")
      : value.replace(/\r\n/g, "\n");
  let current = before;
  let totalReplacements = 0;
  for (let idx = 0; idx < edits.length; idx++) {
    const edit = edits[idx];
    if (!edit.oldText)
      throw new Error(`편집 #${idx + 1}의 oldText는 비어 있을 수 없습니다.`);
    if (edit.oldText.includes("\0") || edit.newText.includes("\0"))
      throw new Error("NUL 바이트는 텍스트 편집에 사용할 수 없습니다.");
    const offsets = lineOffsets(current);
    const totalLines = offsets.length;
    let windowStart = 0;
    let windowEnd = current.length;
    if (edit.startLine !== undefined || edit.endLine !== undefined) {
      const startLine = edit.startLine ?? 1;
      const endLine = edit.endLine ?? totalLines;
      if (
        !Number.isInteger(startLine) ||
        !Number.isInteger(endLine) ||
        startLine < 1 ||
        endLine < startLine ||
        startLine > totalLines
      )
        throw new Error(
          `편집 #${idx + 1}의 줄 범위(${startLine}~${endLine})가 파일 줄 수(${totalLines})와 맞지 않습니다.`,
        );
      windowStart = offsets[startLine - 1];
      windowEnd = endLine < totalLines ? offsets[endLine] : current.length;
    }
    const slice = current.slice(windowStart, windowEnd);
    let needle = edit.oldText;
    let replacement = edit.newText;
    let hits = findOccurrences(slice, needle);
    if (hits.length === 0) {
      const normalizedNeedle = normalizeEol(edit.oldText);
      if (normalizedNeedle !== needle) {
        hits = findOccurrences(slice, normalizedNeedle);
        if (hits.length > 0) {
          needle = normalizedNeedle;
          replacement = normalizeEol(edit.newText);
        }
      }
    }
    if (hits.length > 0) {
      if (hits.length > 1 && !edit.replaceAll)
        throw new Error(
          `편집 #${idx + 1}의 oldText가 ${hits.length}곳에서 일치해 모호합니다. 주변 문맥을 더 포함하거나 startLine/endLine 또는 replaceAll을 지정하세요.`,
        );
      const updatedSlice = edit.replaceAll
        ? slice.split(needle).join(replacement)
        : slice.slice(0, hits[0]) + replacement + slice.slice(hits[0] + needle.length);
      current =
        current.slice(0, windowStart) + updatedSlice + current.slice(windowEnd);
      totalReplacements += edit.replaceAll ? hits.length : 1;
      continue;
    }

    // Fallback passes (still strictly unambiguous unless replaceAll=true):
    // Pass 3: trailing-whitespace tolerant line match.
    // Pass 4: uniform indentation-shifted line match with automatic newText re-indentation.
    let spanMatches = findTrailingTrimmedLineMatches(slice, edit.oldText);
    if (spanMatches.length === 0) {
      spanMatches = findIndentShiftedLineMatches(slice, edit.oldText);
    }
    if (spanMatches.length === 0)
      throw new Error(
        `편집 #${idx + 1}의 oldText를 파일에서 찾지 못했습니다. 최신 파일을 다시 읽고 정확한 원문을 지정하세요.`,
      );
    if (spanMatches.length > 1 && !edit.replaceAll)
      throw new Error(
        `편집 #${idx + 1}의 oldText가 ${spanMatches.length}곳에서 일치해 모호합니다. 주변 문맥을 더 포함하거나 startLine/endLine 또는 replaceAll을 지정하세요.`,
      );
    const chosen = edit.replaceAll ? spanMatches : [spanMatches[0]];
    let rebuilt = "";
    let pos = 0;
    for (const match of chosen) {
      rebuilt += slice.slice(pos, match.start);
      rebuilt += adjustReplacementIndent(edit.newText, match, normalizeEol);
      pos = match.end;
    }
    rebuilt += slice.slice(pos);
    current = current.slice(0, windowStart) + rebuilt + current.slice(windowEnd);
    totalReplacements += chosen.length;
  }
  if (current === before)
    throw new Error("부분 편집 결과 변경된 내용이 없습니다.");
  return { after: current, replacements: totalReplacements };
}
