export const CHILD_SESSION_META_KEY = 'opencode/child-session';

/**
 * OpenCode's ACP adapter projects child subagent updates onto the parent session
 * with `_meta["opencode/child-session"]` when the client does not advertise
 * `opencode/child-session-updates` (Zed does not). Forwarding those updates into
 * the parent Zed thread interleaves different `messageId`s every few words,
 * splitting `Thinking` and answer blocks into tiny fragments. Ned delivers
 * verified subagent completion back to the parent via synthetic messages and
 * tracks live subagent counts in the status HUD instead.
 */
export function isChildSessionUpdate(message: unknown): boolean {
  if (!message || typeof message !== 'object') return false;
  const record = message as { method?: unknown; params?: { update?: { _meta?: Record<string, unknown> } } };
  if (record.method !== 'session/update') return false;
  const meta = record.params?.update?._meta;
  if (!meta || typeof meta !== 'object') return false;
  const child = meta[CHILD_SESSION_META_KEY];
  return Boolean(child && typeof child === 'object');
}
