import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ProjectFiles } from '../src/main/files';
import { atomicJSON } from '../src/main/config';
import type { Proposal } from '../src/shared/contracts';
import { OwnedCommand } from './owned-command';

const isWin = process.platform === 'win32';
const available = (file: string) => lstat(file).then(s => s.isFile() && !s.isSymbolicLink(), () => false);
const MAX_INVARIANTS_BYTES = 64 * 1024;

const invariantRuleSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/),
  severity: z.enum(['high', 'medium', 'low']).default('medium'),
  message: z.string().trim().min(1).max(400),
  languages: z.array(z.enum(['python', 'typescript', 'tsx', 'javascript', 'c', 'cpp', 'csharp', 'java', 'go', 'rust', 'html', 'css', 'json'])).max(16).optional(),
  paths: z.array(z.string().min(1).max(200)).max(16).optional(),
  regex: z.string().min(1).max(500).optional(),
  pattern: z.string().min(1).max(1000).optional(),
}).strict().refine(rule => Boolean(rule.regex || rule.pattern), '각 불변식 규칙은 regex 또는 pattern 중 하나를 지정해야 합니다.');

const invariantsFileSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  rules: z.array(invariantRuleSchema).max(32),
}).strict();

export type ProjectInvariantRule = z.infer<typeof invariantRuleSchema>;

export interface AstSearchInput {
  language: string;
  pattern: string;
  paths?: string[];
  rewrite?: string;
  apply?: boolean;
}

export interface CodeAuditInput {
  paths?: string[];
  categories?: Array<'security' | 'secrets' | 'quality' | 'invariants' | 'venv-ruff'>;
}

export async function loadProjectInvariants(project: string): Promise<{ rules: ProjectInvariantRule[]; source?: string; error?: string }> {
  const nedDir = path.join(project, '.ned');
  const dirStat = await lstat(nedDir).catch(() => undefined);
  if (!dirStat || !dirStat.isDirectory() || dirStat.isSymbolicLink()) return { rules: [] };
  for (const name of ['invariants.yml', 'invariants.yaml', 'invariants.json']) {
    const filePath = path.join(nedDir, name);
    const st = await lstat(filePath).catch(() => undefined);
    if (!st) continue;
    if (!st.isFile() || st.isSymbolicLink()) return { rules: [], source: `.ned/${name}`, error: `.ned/${name}은 심볼릭 링크가 아닌 일반 파일이어야 합니다.` };
    if (st.size > MAX_INVARIANTS_BYTES) return { rules: [], source: `.ned/${name}`, error: `.ned/${name} 크기가 64 KiB 제한을 초과했습니다.` };
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = name.endsWith('.json') ? JSON.parse(raw) : parseYaml(raw);
      const validated = invariantsFileSchema.parse(parsed);
      return { rules: validated.rules, source: `.ned/${name}` };
    } catch (error) {
      return { rules: [], source: `.ned/${name}`, error: `.ned/${name} 파싱 오류: ${error instanceof Error ? error.message : '형식 오류'}` };
    }
  }
  return { rules: [] };
}

export interface AstRewriteHooks {
  approve(message: string, detail: string, signal?: AbortSignal): Promise<boolean>;
  validateEdit?: (session: string, project: string, proposal: Proposal, signal?: AbortSignal) => Promise<void>;
  reserveWrites?: (paths: string[]) => () => void;
  beforeApply?: () => Promise<void>;
}

/** Multilingual AST search/rewrite (ast-grep-py) and offline local security/quality auditing. */
export class AstAuditTools {
  private commands: OwnedCommand;
  private abort = new AbortController();

  constructor(
    private root: string,
    private resources: string,
    private options: {
      approve?: (message: string, detail: string, signal?: AbortSignal) => Promise<boolean>;
      pythonExecutable?: string;
      workerScript?: string;
      siteDirs?: string[];
      resolveVenvPython?: (project: string) => Promise<{ kind: 'venv' | 'conda'; prefix: string; python: string } | undefined>;
      verifyWorkspaceTools?: () => Promise<void>;
    } = {},
  ) {
    this.commands = new OwnedCommand(resources);
  }

  private async pythonBin(): Promise<string> {
    if (this.options.pythonExecutable) return this.options.pythonExecutable;
    if (isWin) {
      const mcpPy = path.join(this.resources, 'runtime/windows-x64/mcp/python/python.exe');
      if (await available(mcpPy)) return mcpPy;
      return path.join(this.resources, 'runtime/windows-x64/openviking/python/python.exe');
    }
    return 'python3';
  }

  private async workerPath(): Promise<string> {
    if (this.options.workerScript) return this.options.workerScript;
    const bundled = path.join(this.resources, 'ned/ast-audit-worker.py');
    if (await available(bundled)) return bundled;
    return path.resolve(typeof __dirname === 'string' ? __dirname : path.join(process.cwd(), 'distribution'), 'ast-audit-worker.py');
  }

  private sites(): string[] {
    if (this.options.siteDirs) return this.options.siteDirs;
    return [path.join(this.resources, 'runtime/windows-x64/workspace-tools/site')];
  }

  private async stageSnapshot(project: string, work: string, requestedPaths?: string[]) {
    const files = new ProjectFiles(project);
    const source = path.join(work, 'source');
    await mkdir(source, { recursive: true, mode: 0o700 });
    const list = requestedPaths?.length ? requestedPaths : await files.list();
    let totalBytes = 0;
    const copied: string[] = [];
    for (const rel of list.slice(0, 400)) {
      const text = await files.read(rel).catch(() => undefined);
      if (text === undefined) continue;
      const bytes = Buffer.byteLength(text);
      if (totalBytes + bytes > 20 * 1024 * 1024) break;
      totalBytes += bytes;
      const dest = path.join(source, rel);
      await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
      await writeFile(dest, text, 'utf8');
      copied.push(rel);
    }
    return { source, copied };
  }

  private workerEnv(work: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      TEMP: work,
      TMP: work,
      TMPDIR: work,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONDONTWRITEBYTECODE: '1',
      DO_NOT_TRACK: '1',
      HF_HUB_OFFLINE: '1',
    };
    for (const key of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATH']) if (process.env[key]) env[key] = process.env[key];
    return env;
  }

  async astSearch(session: string, project: string, input: AstSearchInput, hooks: AstRewriteHooks, signal?: AbortSignal) {
    const combined = signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal;
    combined.throwIfAborted();
    await this.options.verifyWorkspaceTools?.();
    await mkdir(path.join(this.root, 'ast-work'), { recursive: true, mode: 0o700 });
    const work = await mkdtemp(path.join(this.root, 'ast-work/search-'));
    try {
      const { source } = await this.stageSnapshot(project, work, input.paths);
      const reqFile = path.join(work, 'request.json');
      const resultFile = path.join(work, 'result.json');
      await writeFile(reqFile, JSON.stringify({
        mode: 'ast_search',
        work,
        source,
        resultFile,
        sites: this.sites(),
        language: input.language,
        pattern: input.pattern,
        rewrite: input.rewrite,
        paths: input.paths,
      }), { mode: 0o600 });
      const res = await this.commands.run(
        { executable: await this.pythonBin(), args: ['-I', '-B', await this.workerPath(), reqFile], cwd: work, env: this.workerEnv(work) },
        combined,
        60000,
      );
      if (res.exitCode !== 0) throw new Error(`AST 검색 실패: ${res.output.slice(0, 1000)}`);
      const parsed = JSON.parse(await readFile(resultFile, 'utf8'));
      if (parsed.status !== 'ok') throw new Error(parsed.error || 'AST 검색 오류');

      const rewrites: Array<{ path: string; before: string; after: string; replacements: number }> = parsed.rewrites ?? [];
      if (!input.apply || !input.rewrite || !rewrites.length) {
        return {
          status: 'ok',
          engine: parsed.engine,
          language: parsed.language,
          pattern: parsed.pattern,
          matchCount: parsed.matchCount,
          truncated: parsed.truncated === true,
          matches: parsed.matches,
          previewFiles: rewrites.map(r => ({ path: r.path, replacements: r.replacements })),
          applied: false,
        };
      }
      if (parsed.truncated) {
        throw new Error('AST 일치 항목이 상한(200건)을 초과해 부분 치환을 중단했습니다. paths 범위를 좁혀 다시 적용하세요.');
      }

      const files = new ProjectFiles(project);
      const proposals: Proposal[] = [];
      for (const rw of rewrites) {
        const proposal = await files.propose(randomUUID(), rw.path, rw.after);
        if (proposal.before !== rw.before) {
          throw new Error(`스냅샷 이후 파일이 외부에서 변경되어 AST 치환을 중단했습니다: ${rw.path}`);
        }
        await hooks.validateEdit?.(session, project, proposal, combined);
        proposals.push(proposal);
      }
      const summary = rewrites.map(r => `- ${r.path} (${r.replacements}곳 치환)`).join('\n');
      const ok = await hooks.approve(
        `AST 구조 일괄 치환 승인 (${proposals.length}개 파일)`,
        `프로젝트: ${project}\n언어: ${input.language}\n패턴: ${input.pattern}\n치환: ${input.rewrite}\n\n대상 파일:\n${summary}`,
        combined,
      );
      if (!ok) throw new Error('AST 치환을 취소했습니다.');
      combined.throwIfAborted();
      await hooks.beforeApply?.();
      await files.applyBatch(proposals, {
        reserve: hooks.reserveWrites,
        signal: combined,
        validate: proposal => hooks.validateEdit?.(session, project, proposal, combined) ?? Promise.resolve(),
        snapshot: proposal => atomicJSON(path.join(this.root, 'snapshots', session, proposal.id + '.json'), proposal),
        journal: { dir: path.join(this.root, 'batch-journals'), operation: 'ast_search', session },
      });
      return {
        status: 'applied',
        engine: parsed.engine,
        language: parsed.language,
        pattern: parsed.pattern,
        appliedFiles: proposals.length,
        paths: proposals.map(p => p.path),
        matchCount: parsed.matchCount,
      };
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async audit(project: string, input: CodeAuditInput, signal?: AbortSignal) {
    const combined = signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal;
    combined.throwIfAborted();
    await this.options.verifyWorkspaceTools?.();
    const categories = input.categories?.length ? input.categories : ['security', 'secrets', 'quality', 'invariants'];
    const loadedInvariants = categories.includes('invariants') ? await loadProjectInvariants(project) : { rules: [] };
    await mkdir(path.join(this.root, 'audit-work'), { recursive: true, mode: 0o700 });
    const work = await mkdtemp(path.join(this.root, 'audit-work/scan-'));
    try {
      const { source } = await this.stageSnapshot(project, work, input.paths);
      const reqFile = path.join(work, 'request.json');
      const resultFile = path.join(work, 'result.json');
      await writeFile(reqFile, JSON.stringify({
        mode: 'code_audit',
        work,
        source,
        resultFile,
        sites: this.sites(),
        paths: input.paths,
        categories,
        customInvariants: loadedInvariants.rules,
      }), { mode: 0o600 });
      const res = await this.commands.run(
        { executable: await this.pythonBin(), args: ['-I', '-B', await this.workerPath(), reqFile], cwd: work, env: this.workerEnv(work) },
        combined,
        60000,
      );
      if (res.exitCode !== 0) throw new Error(`코드 정적 감사 실패: ${res.output.slice(0, 1000)}`);
      const report = JSON.parse(await readFile(resultFile, 'utf8'));

      // Optional project .venv ruff diagnostics require explicit category request and host approval.
      let ruffUsed = false;
      if (categories.includes('venv-ruff') && this.options.resolveVenvPython) {
        const pyEnv = await this.options.resolveVenvPython(project).catch(() => undefined);
        if (pyEnv) {
          if (!this.options.approve) {
            throw new Error('프로젝트 Python 환경의 Ruff 실행에는 호스트 승인 기능이 필요합니다.');
          }
          const files = new ProjectFiles(project);
          const validatedTargets: string[] = [];
          if (input.paths?.length) {
            for (const rel of input.paths) {
              validatedTargets.push(await files.resolve(rel));
            }
          } else {
            validatedTargets.push(project);
          }
          const ok = await this.options.approve(
            '프로젝트 Python 환경 Ruff 린트 실행',
            `프로젝트: ${project}\n인터프리터: ${pyEnv.python}\n대상: ${input.paths?.length ? input.paths.join(', ') : project}\n\n선택된 프로젝트 환경의 ruff 모듈을 실행합니다.`,
            combined,
          );
          if (!ok) throw new Error('프로젝트 Ruff 실행을 취소했습니다.');
          combined.throwIfAborted();
          const ruffRes = await this.commands.run(
            { executable: pyEnv.python, args: ['-I', '-B', '-m', 'ruff', 'check', '--output-format=json', '--', ...validatedTargets], cwd: work, env: this.workerEnv(work) },
            combined,
            30000,
            undefined,
            1024 * 1024,
          ).catch(() => undefined);
          if (ruffRes && (ruffRes.exitCode === 0 || ruffRes.exitCode === 1) && !ruffRes.outputTruncated && ruffRes.stdout.trim().startsWith('[')) {
            try {
              const ruffItems = JSON.parse(ruffRes.stdout) as Array<{ code?: string; message?: string; filename?: string; location?: { row?: number } }>;
              ruffUsed = true;
              for (const item of ruffItems.slice(0, 100)) {
                const rel = item.filename ? path.relative(project, item.filename).replaceAll('\\', '/') : '';
                report.findings.push({
                  rule: `RUFF-${item.code ?? 'LINT'}`,
                  severity: 'low',
                  category: 'quality',
                  path: rel,
                  line: item.location?.row ?? 1,
                  message: item.message ?? '',
                });
                report.summary.low = (report.summary.low ?? 0) + 1;
                report.totalFindings = (report.totalFindings ?? 0) + 1;
              }
            } catch {}
          }
        }
      }
      return {
        ...report,
        ruffUsed,
        ...(loadedInvariants.source ? { invariantsSource: loadedInvariants.source } : {}),
        ...(loadedInvariants.error ? { invariantsError: loadedInvariants.error } : {}),
      };
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Fast read-only post-edit invariant check triggered when .ned/invariants.{yml,yaml,json} exists or for C/C++ lock-IO checks. */
  async checkEditedFileInvariants(project: string, editedRelativePath: string, signal?: AbortSignal): Promise<Array<{ rule: string; severity: string; line: number; message: string }> | undefined> {
    if (signal?.aborted) return undefined;
    const loaded = await loadProjectInvariants(project);
    const ext = path.extname(editedRelativePath).toLowerCase();
    const isCppOrGate = ['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp', '.hxx'].includes(ext) || /(?:^|\/)(?:test|tests|gate|selftest)[^/]*\.(?:c|cc|cpp|cxx|h|hpp|ts|tsx|js|mjs|py)$/i.test(editedRelativePath);
    if (!loaded.rules.length && !loaded.error && !isCppOrGate) return undefined;
    if (loaded.error) {
      return [{ rule: 'INVARIANTS-CONFIG', severity: 'medium', line: 1, message: loaded.error }];
    }
    try {
      const report = await this.audit(project, { paths: [editedRelativePath], categories: ['invariants'] }, signal);
      const findings = Array.isArray(report?.findings) ? report.findings : [];
      if (!findings.length) return undefined;
      return findings.slice(0, 20).map((f: any) => ({
        rule: String(f.rule ?? 'INVARIANT'),
        severity: String(f.severity ?? 'medium'),
        line: Number(f.line ?? 1),
        message: String(f.message ?? ''),
      }));
    } catch {
      return undefined;
    }
  }

  async close() {
    this.abort.abort();
    await this.commands.close();
  }
}
