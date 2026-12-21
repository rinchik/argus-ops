import { parsePayload, type ExecutionEvent } from '../api/types.js';

export type TimelineKind =
  | 'user'
  | 'assistant'
  | 'reasoning'
  | 'tool-call'
  | 'tool-start'
  | 'tool-end'
  | 'error'
  | 'lifecycle'
  | 'event';

export interface TimelineEntry {
  id: string;
  kind: TimelineKind;
  /** user = input; model = model-generated; tool = actual tool execution; system = lifecycle */
  origin: 'user' | 'model' | 'tool' | 'system';
  title: string;
  text: string | null;
  seq: number;
  at: string;
  payload: Record<string, unknown>;
  toolName?: string;
  toolCallId?: string;
  durationMs?: number;
  isError?: boolean;
  collapsedByDefault: boolean;
  note?: string;
}

type ContentBlock = { type?: string; text?: unknown; thinking?: unknown };

function blocksOf(message: Record<string, unknown>): ContentBlock[] {
  return Array.isArray(message['content']) ? (message['content'] as ContentBlock[]) : [];
}

export function messageText(message: Record<string, unknown>): string | null {
  if (message['role'] !== 'assistant' && message['role'] !== 'user') return null;
  if (typeof message['content'] === 'string') return message['content'];
  const texts = blocksOf(message)
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string);
  return texts.length ? texts.join('') : null;
}

export function messageReasoning(message: Record<string, unknown>): string | null {
  if (message['role'] !== 'assistant') return null;
  const texts = blocksOf(message)
    .filter(
      (b) => (b.type === 'thinking' || b.type === 'reasoning') && typeof b.thinking === 'string',
    )
    .map((b) => b.thinking as string);
  return texts.length ? texts.join('') : null;
}

export function toolResultText(payload: Record<string, unknown>): string | null {
  const result = payload['result'];
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') {
    const content = (result as Record<string, unknown>)['content'];
    if (Array.isArray(content)) {
      const texts = content
        .filter(
          (b): b is ContentBlock =>
            typeof b === 'object' && b !== null && (b as ContentBlock).type === 'text',
        )
        .map((b) => (typeof b.text === 'string' ? b.text : ''));
      if (texts.length) return texts.join('');
    }
    if (typeof (result as Record<string, unknown>)['text'] === 'string') {
      return (result as Record<string, unknown>)['text'] as string;
    }
  }
  return null;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Reconstruct streamed Pi events into readable, chronological timeline
 * entries. Token deltas are coalesced into complete messages; the raw
 * payload of every source event stays attached for audit inspection.
 * Model text and actual tool results are never merged: tool_execution_end
 * entries are origin 'tool', assistant text is origin 'model'.
 */
export function buildTimeline(events: readonly ExecutionEvent[]): TimelineEntry[] {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const entries: TimelineEntry[] = [];
  let textBuffer: { entry: TimelineEntry; raw: Record<string, unknown>[] } | null = null;
  let reasoningBuffer: { entry: TimelineEntry; raw: Record<string, unknown>[] } | null = null;
  let pendingUser: { entry: TimelineEntry; raw: Record<string, unknown>[] } | null = null;

  const flushText = (): void => {
    if (textBuffer) {
      entries.push(textBuffer.entry);
      textBuffer = null;
    }
  };
  const flushReasoning = (): void => {
    if (reasoningBuffer) {
      entries.push(reasoningBuffer.entry);
      reasoningBuffer = null;
    }
  };
  const flushUser = (): void => {
    if (pendingUser) {
      entries.push(pendingUser.entry);
      pendingUser = null;
    }
  };

  for (const event of sorted) {
    const payload = parsePayload(event.payload);
    const update = payload['assistantMessageEvent'] as Record<string, unknown> | undefined;

    if (event.event_type === 'message_update' && update) {
      if (update['type'] === 'text_delta' && typeof update['delta'] === 'string') {
        if (!textBuffer) {
          textBuffer = {
            entry: {
              id: `seq-${event.seq}-text`,
              kind: 'assistant',
              origin: 'model',
              title: 'Assistant message',
              text: '',
              seq: event.seq,
              at: event.created_at,
              payload,
              collapsedByDefault: false,
            },
            raw: [],
          };
        }
        textBuffer.entry.text = `${textBuffer.entry.text ?? ''}${update['delta']}`;
        textBuffer.raw.push(payload);
        continue;
      }
      if (update['type'] === 'thinking_delta' && typeof update['delta'] === 'string') {
        if (!reasoningBuffer) {
          reasoningBuffer = {
            entry: {
              id: `seq-${event.seq}-reasoning`,
              kind: 'reasoning',
              origin: 'model',
              title: 'Reasoning',
              text: '',
              seq: event.seq,
              at: event.created_at,
              payload,
              collapsedByDefault: true,
            },
            raw: [],
          };
        }
        reasoningBuffer.entry.text = `${reasoningBuffer.entry.text ?? ''}${update['delta']}`;
        reasoningBuffer.raw.push(payload);
        continue;
      }
      if (update['type'] === 'toolcall_end') {
        flushText();
        flushReasoning();
        const call = update['toolCall'] as Record<string, unknown> | undefined;
        if (call && typeof call['name'] === 'string') {
          entries.push({
            id: `seq-${event.seq}-toolcall`,
            kind: 'tool-call',
            origin: 'model',
            title: `Model requested tool: ${call['name']}`,
            text: null,
            seq: event.seq,
            at: event.created_at,
            payload,
            toolName: call['name'],
            toolCallId: str(call['id']),
            collapsedByDefault: true,
            note: 'Model-generated request only — the tool has not run yet. See the following tool execution entries for the actual result.',
          });
        }
        continue;
      }
      if (update['type'] === 'error') {
        flushText();
        flushReasoning();
        entries.push({
          id: `seq-${event.seq}-error`,
          kind: 'error',
          origin: 'model',
          title: 'Stream error',
          text: str(update['error']) ?? str(update['reason']) ?? null,
          seq: event.seq,
          at: event.created_at,
          payload,
          collapsedByDefault: false,
        });
        continue;
      }
      continue; // other assistantMessageEvent types: keep raw via generic path below only if needed
    }

    if (event.event_type === 'message_start') {
      flushText();
      flushReasoning();
      const message = payload['message'] as Record<string, unknown> | undefined;
      if (message?.['role'] === 'user') {
        pendingUser = {
          entry: {
            id: `seq-${event.seq}-user`,
            kind: 'user',
            origin: 'user',
            title: 'User message',
            text: messageText(message),
            seq: event.seq,
            at: event.created_at,
            payload,
            collapsedByDefault: false,
          },
          raw: [payload],
        };
      }
      continue;
    }

    if (event.event_type === 'message_end') {
      const message = payload['message'] as Record<string, unknown> | undefined;
      if (message?.['role'] === 'user') {
        if (pendingUser) {
          const text = messageText(message);
          if (text) pendingUser.entry.text = text;
          pendingUser.entry.payload = payload;
          flushUser();
        } else {
          entries.push({
            id: `seq-${event.seq}-user`,
            kind: 'user',
            origin: 'user',
            title: 'User message',
            text: messageText(message),
            seq: event.seq,
            at: event.created_at,
            payload,
            collapsedByDefault: false,
          });
        }
        continue;
      }
      if (message?.['role'] === 'assistant') {
        const fullText = messageText(message);
        if (fullText !== null) {
          if (textBuffer) {
            // Prefer the complete authoritative message over coalesced deltas.
            textBuffer.entry.text = fullText;
            textBuffer.entry.payload = payload;
            flushText();
          } else {
            entries.push({
              id: `seq-${event.seq}-assistant`,
              kind: 'assistant',
              origin: 'model',
              title: 'Assistant message',
              text: fullText,
              seq: event.seq,
              at: event.created_at,
              payload,
              collapsedByDefault: false,
            });
          }
        } else {
          flushText();
        }
        const reasoning = messageReasoning(message);
        if (reasoning) {
          if (reasoningBuffer) {
            reasoningBuffer.entry.text = reasoning;
            reasoningBuffer.entry.payload = payload;
            flushReasoning();
          } else {
            entries.push({
              id: `seq-${event.seq}-reasoning`,
              kind: 'reasoning',
              origin: 'model',
              title: 'Reasoning',
              text: reasoning,
              seq: event.seq,
              at: event.created_at,
              payload,
              collapsedByDefault: true,
            });
          }
        } else {
          flushReasoning();
        }
        continue;
      }
      flushText();
      flushReasoning();
      continue;
    }

    if (event.event_type === 'tool_execution_start') {
      flushText();
      flushReasoning();
      entries.push({
        id: `seq-${event.seq}-tool-start`,
        kind: 'tool-start',
        origin: 'tool',
        title: `Tool started: ${str(payload['toolName']) ?? 'unknown'}`,
        text: null,
        seq: event.seq,
        at: event.created_at,
        payload,
        toolName: str(payload['toolName']),
        toolCallId: str(payload['toolCallId']),
        collapsedByDefault: true,
      });
      continue;
    }

    if (event.event_type === 'tool_execution_end') {
      flushText();
      flushReasoning();
      entries.push({
        id: `seq-${event.seq}-tool-end`,
        kind: 'tool-end',
        origin: 'tool',
        title: `Tool finished: ${str(payload['toolName']) ?? 'unknown'}${payload['isError'] === true ? ' (error)' : ''}`,
        text: toolResultText(payload),
        seq: event.seq,
        at: event.created_at,
        payload,
        toolName: str(payload['toolName']),
        toolCallId: str(payload['toolCallId']),
        durationMs: typeof payload['durationMs'] === 'number' ? payload['durationMs'] : undefined,
        isError: payload['isError'] === true,
        collapsedByDefault: false,
      });
      continue;
    }

    if (
      ['agent_start', 'agent_end', 'agent_settled', 'turn_start', 'turn_end'].includes(
        event.event_type,
      )
    ) {
      flushText();
      flushReasoning();
      const titles: Record<string, string> = {
        agent_start: 'Agent run started',
        agent_end: 'Agent run ended',
        agent_settled: payload['aborted'] === true ? 'Agent settled (aborted)' : 'Agent settled',
        turn_start: 'Turn started',
        turn_end: 'Turn ended',
      };
      entries.push({
        id: `seq-${event.seq}-${event.event_type}`,
        kind: 'lifecycle',
        origin: 'system',
        title: titles[event.event_type] ?? event.event_type,
        text: null,
        seq: event.seq,
        at: event.created_at,
        payload,
        collapsedByDefault: true,
      });
      continue;
    }

    // Any other event type: preserve it, expandable, with raw payload.
    entries.push({
      id: `seq-${event.seq}-${event.event_type}`,
      kind: 'event',
      origin: 'system',
      title: event.event_type,
      text: null,
      seq: event.seq,
      at: event.created_at,
      payload,
      collapsedByDefault: true,
    });
  }
  flushText();
  flushReasoning();
  flushUser();
  return entries;
}
