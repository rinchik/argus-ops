/**
 * Pi command and retry surface classification (task 04.6a).
 * Only reviewed slash commands and documented queue/abort
 * operations may proceed. Shell shortcuts, uploads,
 * installers/updaters, cloud login/model operations, raw RPC,
 * and unknown extension commands are rejected before any tool
 * starts. Automatic retry is capped and never fires while a
 * run is active.
 */
export type PromptDisposition = 'started' | 'queued' | 'handled';

export const REVIEWED_SLASH_COMMANDS = new Set(['/help']);

/** Documented RPC operations that are safe without a grant. */
export const SAFE_RPC_OPERATIONS = new Set(['clear_queue', 'abort', 'get_state', 'get_commands']);

const DENIED_PREFIXES = ['/share', '/bug', '/install', '/update', '/login', '/logout', '/cloud'];

export type CommandVerdict =
  | { readonly verdict: 'allow'; readonly kind: 'slash' | 'rpc' | 'prompt' }
  | { readonly verdict: 'deny'; readonly reason: string };

export function classifySlashCommand(
  command: string,
  allowlist = REVIEWED_SLASH_COMMANDS,
): CommandVerdict {
  const name = command.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (DENIED_PREFIXES.some((prefix) => name === prefix || name.startsWith(prefix + '-'))) {
    return { verdict: 'deny', reason: 'command is explicitly denied (upload/installer/cloud)' };
  }
  if (allowlist.has(name)) return { verdict: 'allow', kind: 'slash' };
  return { verdict: 'deny', reason: 'unknown extension slash command' };
}

export function classifyInput(input: string): CommandVerdict {
  const trimmed = input.trim();
  if (trimmed.startsWith('!')) {
    return { verdict: 'deny', reason: 'direct shell shortcut (!/!!) is denied' };
  }
  if (trimmed.startsWith('/')) return classifySlashCommand(trimmed);
  return { verdict: 'allow', kind: 'prompt' };
}

export function classifyRpcOperation(operation: string): CommandVerdict {
  if (SAFE_RPC_OPERATIONS.has(operation)) return { verdict: 'allow', kind: 'rpc' };
  return { verdict: 'deny', reason: 'raw or unknown RPC operation is denied' };
}

export function handleDisposition(disposition: PromptDisposition): {
  readonly action: 'start' | 'queue' | 'record-only';
} {
  switch (disposition) {
    case 'started':
      return { action: 'start' };
    case 'queued':
      return { action: 'queue' };
    case 'handled':
      return { action: 'record-only' };
  }
}

export function shouldAutoRetry(attempt: number, activeRun: boolean, maxAttempts = 2): boolean {
  if (activeRun) return false;
  return attempt < maxAttempts;
}
