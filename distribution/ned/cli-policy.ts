import type { PermissionMode } from './permission-policy';

export interface SessionExecutionPolicy {
  origin: 'zed' | 'cli';
  clientId?: string;
  projectName?: string;
  permissionMode?: PermissionMode;
  readOnly: boolean;
  disableSubagents: boolean;
  disableMemory: boolean;
  nonInteractive: boolean;
}

export interface CliAttachParams {
  cwd: string;
  pid: number;
  clientKind: 'tui' | 'run';
  permissionOverride?: PermissionMode;
  readOnly?: boolean;
  disableSubagents?: boolean;
  disableMemory?: boolean;
  nonInteractive?: boolean;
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
  clientKind: 'tui' | 'run';
  policy: SessionExecutionPolicy;
  sessions: Set<string>;
}

export interface CliHostStatus {
  mode: 'gui' | 'headless';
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
