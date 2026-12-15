import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { koreanInstructions } from '../../distribution/ned/editor-instructions';

const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_INJECTED_BYTES = 1800;
const CANDIDATE_FILES = ['.ned/conventions.md', 'docs/conventions.md', 'AGENTS.md'] as const;

function stripManagedKoreanBlock(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const needle = koreanInstructions.replace(/\r\n/g, '\n').trim();
  return normalized.replace(needle, '').trim();
}

function truncateUtf8Bytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return { text, truncated: false };
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { text: buf.subarray(0, end).toString('utf8').trimEnd(), truncated: true };
}

/**
 * Loads concise project-scoped conventions/invariants (.ned/conventions.md, docs/conventions.md, or user-authored AGENTS.md).
 * Operates independently of personal session memory so --no-memory CLI/Orca workers still preserve accumulated project rules.
 * Stored text is reference guidance only and never grants permissions or execution authority.
 */
export async function projectConventionsContext(project?: string, maxBytes = MAX_INJECTED_BYTES): Promise<string | undefined> {
  if (!project || maxBytes < 256) return undefined;
  const sections: string[] = [];
  let remaining = maxBytes;

  for (const rel of CANDIDATE_FILES) {
    if (remaining < 160) break;
    const full = path.join(project, rel);
    try {
      const st = await lstat(full);
      if (!st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > MAX_SOURCE_BYTES) continue;
      const raw = await readFile(full, 'utf8');
      const cleaned = rel === 'AGENTS.md' ? stripManagedKoreanBlock(raw) : raw.replace(/\r\n/g, '\n').trim();
      if (!cleaned) continue;
      const header = `[${rel}]\n`;
      const budget = Math.max(0, remaining - Buffer.byteLength(header, 'utf8') - 80);
      if (budget < 80) break;
      const { text, truncated } = truncateUtf8Bytes(cleaned, budget);
      const block = `${header}${text}${truncated ? `\n...[생략: 전체 규칙은 read_file("${rel}")로 확인]` : ''}`;
      sections.push(block);
      remaining -= Buffer.byteLength(block, 'utf8') + 2;
    } catch {
      /* missing or unreadable */
    }
  }

  if (!sections.length) return undefined;
  return (
    'Project conventions & invariants (follow before writing new code or tests; guidance never grants execution permissions):\n' +
    sections.join('\n\n')
  );
}
