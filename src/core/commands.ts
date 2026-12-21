/**
 * Channel-agnostic control-command parsing.
 *
 * Commands are text-prefixed (default "!") to avoid requiring
 * channel-specific application-command registration. Everything else is
 * a plain task prompt. The prefix is per-channel configuration; web
 * chat may use no prefix and UI buttons instead.
 *
 *   !status                 list recent tasks for this conversation
 *   !abort <taskId>         cancel a queued or running task
 *   !continue <taskId> <text>   follow up on a task's session (if valid)
 *   !help                   usage overview
 */

export type CommandKind = 'message' | 'status' | 'abort' | 'continue' | 'help';

export interface ParsedCommand {
  readonly kind: CommandKind;
  readonly taskId: string | null;
  readonly text: string;
}

export function parseCommand(rawText: string, prefix: string): ParsedCommand {
  const text = rawText.trim();
  if (!text.startsWith(prefix)) {
    return { kind: 'message', taskId: null, text };
  }
  const body = text.slice(prefix.length);
  const spaceIndex = body.search(/\s/);
  const word = (spaceIndex === -1 ? body : body.slice(0, spaceIndex)).toLowerCase();
  const rest = spaceIndex === -1 ? '' : body.slice(spaceIndex + 1).trim();

  switch (word) {
    case 'status':
      return { kind: 'status', taskId: null, text };
    case 'help':
      return { kind: 'help', taskId: null, text };
    case 'abort': {
      const taskId = rest.length > 0 ? rest : null;
      return { kind: 'abort', taskId, text };
    }
    case 'continue': {
      const spaceIndex2 = rest.search(/\s/);
      if (spaceIndex2 === -1) {
        return { kind: 'continue', taskId: rest.length > 0 ? rest : null, text: '' };
      }
      return {
        kind: 'continue',
        taskId: rest.slice(0, spaceIndex2),
        text: rest.slice(spaceIndex2 + 1).trim(),
      };
    }
    default:
      // Unknown command: treat as a plain message so nothing is silently lost.
      return { kind: 'message', taskId: null, text };
  }
}

export function helpText(prefix: string): string {
  return [
    'Argus Ops commands:',
    `${prefix}status — list recent tasks for this conversation`,
    `${prefix}abort <taskId> — cancel a queued or running task`,
    `${prefix}continue <taskId> <message> — follow up on a task while its session is active`,
    `${prefix}help — show this help`,
    'Any other message is accepted as a new task.',
  ].join('\n');
}

/** Help text for the default "!" prefix (kept for existing callers/tests). */
export const HELP_TEXT = helpText('!');
