import path from 'node:path';
import type { PermissionMode } from './permission-policy';

export const ORCA_SHARED_SKILL_IDS = ['orchestration', 'orca-cli'] as const;

export interface SessionExecutionPolicy {
  origin: 'zed' | 'cli' | 'acp';
  clientId?: string;
  projectName?: string;
  permissionMode?: PermissionMode;
  readOnly: boolean;
  disableSubagents: boolean;
  disableMemory: boolean;
  nonInteractive: boolean;
  orcaContext?: boolean;
  orcaEnv?: Record<string, string>;
  orcaPathEntries?: string[];
}

export interface CliAttachParams {
  cwd: string;
  pid: number;
  clientKind: 'tui' | 'run' | 'acp';
  handoff?: boolean;
  permissionOverride?: PermissionMode;
  readOnly?: boolean;
  disableSubagents?: boolean;
  disableMemory?: boolean;
  nonInteractive?: boolean;
  orcaContext?: boolean;
  orcaEnv?: Record<string, string>;
  orcaPathEntries?: string[];
}

export interface CliAttachResult {
  clientId: string;
  clientToken: string;
  cwd: string;
  sidecarUrl: string;
  sidecarPassword: string;
  effectivePermission: PermissionMode;
}

export interface CliClientContext {
  clientId: string;
  clientToken: string;
  cwd: string;
  pid: number;
  clientKind: 'tui' | 'run' | 'acp';
  policy: SessionExecutionPolicy;
  sessions: Set<string>;
}

export interface CliHostStatus {
  mode: 'tray' | 'gui' | 'headless';
  version: string;
  editorRunning: boolean;
  cliPeers: number;
  cliSessions: number;
  permissionMode: PermissionMode;
  knowledgeStatus: string;
  memoryEnabled: boolean;
}

const READ_ONLY_BLOCKED_TOOLS = new Set([
  'propose_edit',
  'patch_file',
  'delete_file',
  'run_terminal',
  'build_project',
  'git_stage',
  'git_commit',
  'run_python',
  'choose_python_environment',
  'diagram_generate',
  'knowledge_remember',
  'knowledge_forget',
  'knowledge_index',
  'desktop_click',
  'desktop_type',
  'desktop_key',
  'desktop_hotkey',
  'desktop_scroll',
  'desktop_drag',
  'desktop_launch',
  'desktop_focus',
  'desktop_close',
  'desktop_wait',
  'desktop_screenshot',
  'desktop_tree',
  'desktop_windows',
]);

/**
 * Determines whether a host tool invocation mutates files, executes commands/code,
 * modifies knowledge/git/desktop state, or spawns external processes, and therefore
 * must be blocked in `--read-only` CLI sessions.
 */
export function isReadOnlyBlockedTool(name: string, args: unknown): boolean {
  if (READ_ONLY_BLOCKED_TOOLS.has(name)) return true;
  if (name === 'ned_user_mcp') return true;
  const record = args && typeof args === 'object' ? args as Record<string, unknown> : undefined;
  if (name === 'manage_python_venv') {
    return record?.operation !== 'status' && record?.operation !== 'freeze';
  }
  if (name === 'python_app_preview') {
    return record?.operation !== 'status';
  }
  if (name === 'project_checkpoint') {
    return record?.operation === 'create' || record?.operation === 'restore' || record?.operation === 'recover_batch';
  }
  if (name === 'worktree_sandbox') {
    return record?.operation === 'create' || record?.operation === 'apply' || record?.operation === 'discard';
  }
  if (name === 'spec_workflow') {
    return record?.operation === 'init';
  }
  if (name === 'ast_search') {
    return record?.apply === true;
  }
  if (name === 'api_mock_server') {
    return record?.operation !== 'status';
  }
  if (name === 'api_contract_test') {
    const methods = Array.isArray(record?.methods) ? record.methods : [];
    return methods.some(m => typeof m === 'string' && !['GET', 'HEAD'].includes(m.toUpperCase()));
  }
  if (name === 'spawn_subagent') {
    return record?.role === 'worker';
  }
  return false;
}

const ORCA_ENV_KEY_PATTERN = /^ORCA_[A-Z0-9_]{1,96}$/;
const BLOCKED_ORCA_ENV_PREFIX = /^ORCA_(?:OPENCODE_|DATA_ACCOUNT_)/;

export function sanitizeOrcaEnv(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const result: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 64) break;
    if (!ORCA_ENV_KEY_PATTERN.test(key) || BLOCKED_ORCA_ENV_PREFIX.test(key)) continue;
    if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) continue;
    result[key] = value;
    count++;
  }
  return count > 0 ? result : undefined;
}

export function sanitizeOrcaPathEntries(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    if (result.length >= 8) break;
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > 1024 || /[\0\r\n]/.test(trimmed)) continue;
    if (!path.isAbsolute(trimmed) && !/^[a-z]:[\\/]/i.test(trimmed)) continue;
    const key = process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result.length > 0 ? result : undefined;
}

export function extractOrcaSessionContext(env: NodeJS.ProcessEnv = process.env): {
  orcaContext: boolean;
  orcaEnv?: Record<string, string>;
  orcaPathEntries?: string[];
} {
  const orcaEnv = sanitizeOrcaEnv(env);
  const orcaContext = Boolean(
    orcaEnv ||
    env.NED_ORCA_CONTEXT === '1' ||
    env.NED_OPENCODE_VERSION_COMPAT === '1' ||
    env.OPENCODE_CLIENT === 'acp'
  );
  if (!orcaContext) return { orcaContext: false };
  const pathCandidates: string[] = [];
  const cliCommand = orcaEnv?.ORCA_CLI_COMMAND?.trim();
  if (cliCommand && (path.isAbsolute(cliCommand) || /^[a-z]:[\\/]/i.test(cliCommand))) {
    const dir = path.win32.isAbsolute(cliCommand) ? path.win32.dirname(cliCommand) : path.dirname(cliCommand);
    if (dir) pathCandidates.push(dir);
  }
  const rawPath = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1];
  if (rawPath) {
    for (const part of rawPath.split(path.delimiter)) {
      const trimmed = part.trim();
      if (trimmed && /\borca\b/i.test(trimmed)) pathCandidates.push(trimmed);
    }
  }
  const orcaPathEntries = sanitizeOrcaPathEntries(pathCandidates);
  return {
    orcaContext: true,
    ...(orcaEnv ? { orcaEnv } : {}),
    ...(orcaPathEntries ? { orcaPathEntries } : {}),
  };
}
