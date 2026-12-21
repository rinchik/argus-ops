import type { PiContentBlock, PiMessage, PiSessionEvent, PiUsage } from './protocol.js';

/**
 * Runtime-narrowing helpers over raw Pi session events.
 *
 * The protocol may add fields or events; every extractor here fails soft
 * (returns null/undefined) rather than throwing on shapes it does not know.
 */

export function isSessionEvent(value: unknown): value is PiSessionEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    !('command' in value)
  );
}

export function isCommandResponse(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'response' &&
    typeof (value as { command?: unknown }).command === 'string'
  );
}

/** Text delta from a message_update event, if any. */
export function textDelta(event: PiSessionEvent): string | null {
  const update = event.assistantMessageEvent;
  if (update?.type === 'text_delta' && typeof update.delta === 'string') return update.delta;
  return null;
}

/** Reasoning (thinking) delta from a message_update event, if any. */
export function thinkingDelta(event: PiSessionEvent): string | null {
  const update = event.assistantMessageEvent;
  if (update?.type === 'thinking_delta' && typeof update.delta === 'string') return update.delta;
  return null;
}

/** Latest cumulative usage reported on a message_update, if present. */
export function usageOf(event: PiSessionEvent): PiUsage | null {
  return event.usage ?? null;
}

function contentBlocks(message: PiMessage): readonly PiContentBlock[] {
  const content = message.content;
  return Array.isArray(content) ? (content as readonly PiContentBlock[]) : [];
}

/** Concatenated text blocks of a completed assistant message. */
export function assistantText(message: PiMessage): string | null {
  if (message.role !== 'assistant') return null;
  const texts = contentBlocks(message)
    .filter((block) => block.type === 'text' && typeof block['text'] === 'string')
    .map((block) => block['text'] as string);
  return texts.length > 0 ? texts.join('') : null;
}

/** Concatenated reasoning blocks of a completed assistant message (stored, never sent to Discord). */
export function assistantReasoning(message: PiMessage): string | null {
  if (message.role !== 'assistant') return null;
  const texts = contentBlocks(message)
    .filter(
      (block) =>
        (block.type === 'thinking' || block.type === 'reasoning') &&
        typeof block['thinking'] === 'string',
    )
    .map((block) => block['thinking'] as string);
  return texts.length > 0 ? texts.join('') : null;
}

export interface ToolCallSummary {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
}

/** Tool call announced at the end of a toolcall content block. */
export function toolCallOf(event: PiSessionEvent): ToolCallSummary | null {
  const update = event.assistantMessageEvent;
  if (update?.type !== 'toolcall_end') return null;
  const toolCall = update.toolCall as
    { id?: string; name?: string; arguments?: unknown } | undefined;
  if (!toolCall || typeof toolCall.id !== 'string' || typeof toolCall.name !== 'string')
    return null;
  return { id: toolCall.id, name: toolCall.name, args: toolCall.arguments };
}

export interface ToolExecutionEnd {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly isError: boolean;
  readonly durationMs?: number;
}

/** Tool execution finished event, if the event is one. */
export function toolExecutionEnd(event: PiSessionEvent): ToolExecutionEnd | null {
  if (event.type !== 'tool_execution_end') return null;
  if (typeof event.toolCallId !== 'string' || typeof event.toolName !== 'string') return null;
  return {
    toolCallId: event.toolCallId,
    toolName: event.toolName,
    isError: event.isError === true,
    durationMs: typeof event.durationMs === 'number' ? event.durationMs : undefined,
  };
}

export interface ToolExecutionStart {
  readonly toolCallId: string;
  readonly toolName: string;
}

/** Tool execution started event, if the event is one. */
export function toolExecutionStartInfo(event: PiSessionEvent): ToolExecutionStart | null {
  if (event.type !== 'tool_execution_start') return null;
  if (typeof event.toolCallId !== 'string' || typeof event.toolName !== 'string') return null;
  return { toolCallId: event.toolCallId, toolName: event.toolName };
}

/** Error reason carried by a message_update error event or agent_end failure. */
export function streamErrorOf(event: PiSessionEvent): string | null {
  const update = event.assistantMessageEvent;
  if (update?.type === 'error' && typeof update.error === 'string') return update.error;
  return null;
}

/** Final assistant text from a message_end event carrying an assistant message. */
export function finalAssistantText(event: PiSessionEvent): string | null {
  if (event.type !== 'message_end' || !event.message) return null;
  return assistantText(event.message);
}

/** Image block extracted from an assistant message or tool result (Phase 11).
 *  Supports both flat `{type:'image', data, mimeType}` and nested
 *  `{type:'image', source:{type:'base64', data, media_type}}` shapes;
 *  unknown shapes fail soft. Base64 stays transient — callers store it. */
export interface ExtractedImage {
  readonly data: string;
  readonly mimeType: string;
}

export function imageBlocksOf(event: PiSessionEvent): ExtractedImage[] {
  const found: ExtractedImage[] = [];
  const collect = (content: unknown): void => {
    if (!Array.isArray(content)) return;
    for (const block of content as readonly PiContentBlock[]) {
      if (block.type !== 'image') continue;
      if (typeof block['data'] === 'string' && typeof block['mimeType'] === 'string') {
        found.push({ data: block['data'], mimeType: block['mimeType'] });
      } else if (block['source'] && typeof block['source'] === 'object') {
        const source = block['source'] as Record<string, unknown>;
        if (typeof source['data'] === 'string' && typeof source['media_type'] === 'string') {
          found.push({ data: source['data'], mimeType: source['media_type'] });
        }
      }
    }
  };
  if (event.type === 'message_end' && event.message) collect(event.message.content);
  if (event.type === 'tool_execution_end') {
    const result = event.result;
    if (
      result &&
      typeof result === 'object' &&
      Array.isArray((result as { content?: unknown }).content)
    ) {
      collect((result as { content: unknown }).content);
    } else if (Array.isArray(result)) {
      collect(result);
    }
  }
  return found;
}
