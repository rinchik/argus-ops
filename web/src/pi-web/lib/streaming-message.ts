import type { ClientAssistantMessageEvent } from './agent-event-wire';
import { normalizeStreamingToolCalls } from './normalize';
import type { AgentMessage, AssistantContentBlock, AssistantMessage } from './types';

export type { ClientAssistantMessageEvent } from './agent-event-wire';

export interface StreamingState {
  isStreaming: boolean;
  streamingMessage: AssistantMessage | null;
}

export type StreamAction =
  | { type: 'start' }
  | { type: 'resume' }
  | { type: 'snapshot'; message: AgentMessage }
  | { type: 'delta'; event: ClientAssistantMessageEvent }
  | { type: 'end' };

export const INITIAL_STREAMING_STATE: StreamingState = {
  isStreaming: false,
  streamingMessage: null,
};

function updateContentBlock(
  state: StreamingState,
  contentIndex: number,
  update: (current: AssistantContentBlock | undefined) => AssistantContentBlock | null,
): StreamingState {
  const message = state.streamingMessage;
  if (!message || !Number.isInteger(contentIndex) || contentIndex < 0) return state;

  const content = [...message.content];
  // Writing a later contentIndex into a shorter array creates holes;
  // a later spread would materialize them as `undefined` entries and
  // crash renderers reading `block.type`. Fill gaps densely with an
  // empty text placeholder (invisible) so indices stay stable and a
  // later *_start for a gap index can overwrite it.
  while (content.length <= contentIndex) {
    content.push({ type: 'text', text: '' });
  }
  const nextBlock = update(content[contentIndex]);
  if (!nextBlock) return state;
  content[contentIndex] = nextBlock;
  return {
    isStreaming: true,
    streamingMessage: { ...message, content },
  };
}

function applyDelta(state: StreamingState, event: ClientAssistantMessageEvent): StreamingState {
  switch (event.type) {
    case 'text_start':
      // pi-ai documents `partial` as a shared live response-so-far helper, not
      // an event-time snapshot, and blocks as empty at their `*_start` and
      // grown only by `*_delta` until the authoritative `*_end`. By the time
      // this start is consumed the helper may already carry the block's first
      // delta, so a start must reset the block instead of keeping snapshot
      // text: otherwise that chunk renders twice until `text_end` arrives.
      return updateContentBlock(state, event.contentIndex, () => ({ type: 'text', text: '' }));
    case 'text_delta':
      return updateContentBlock(state, event.contentIndex, (current) =>
        current?.type === 'text'
          ? { ...current, text: current.text + (event.delta ?? '') }
          : { type: 'text', text: event.delta ?? '' },
      );
    case 'text_end':
      return updateContentBlock(state, event.contentIndex, (current) => ({
        ...(current?.type === 'text' ? current : {}),
        type: 'text',
        text: event.content ?? '',
      }));
    case 'thinking_start':
      // Same snapshot leak as text_start: reset, or the first thinking chunk
      // renders twice until `thinking_end` replaces the block.
      return updateContentBlock(state, event.contentIndex, () => ({
        type: 'thinking',
        thinking: '',
      }));
    case 'thinking_delta':
      return updateContentBlock(state, event.contentIndex, (current) =>
        current?.type === 'thinking'
          ? { ...current, thinking: current.thinking + (event.delta ?? '') }
          : { type: 'thinking', thinking: event.delta ?? '' },
      );
    case 'thinking_end':
      return updateContentBlock(state, event.contentIndex, (current) => ({
        ...(current?.type === 'thinking' ? current : {}),
        type: 'thinking',
        thinking: event.content ?? '',
      }));
    case 'toolcall_start':
      return updateContentBlock(state, event.contentIndex, (current) => {
        if (current?.type === 'toolCall') {
          return {
            ...current,
            toolCallId: event.id ?? current.toolCallId,
            toolName: event.toolName ?? current.toolName,
            // Same snapshot leak as text_start: the deltas rebuild rawInput.
            rawInput: '',
          };
        }
        return {
          type: 'toolCall',
          toolCallId: event.id ?? '',
          toolName: event.toolName ?? '',
          input: {},
          rawInput: '',
        };
      });
    case 'toolcall_delta':
      return updateContentBlock(state, event.contentIndex, (current) =>
        current?.type === 'toolCall'
          ? {
              ...current,
              toolCallId: event.id || current.toolCallId,
              toolName: event.toolName || current.toolName,
              rawInput: (current.rawInput ?? '') + (event.delta ?? ''),
            }
          : {
              type: 'toolCall',
              toolCallId: event.id ?? '',
              toolName: event.toolName ?? '',
              input: {},
              rawInput: event.delta ?? '',
            },
      );
    case 'toolcall_end': {
      const toolCall = event.toolCall;
      if (!toolCall) return state;
      return updateContentBlock(state, event.contentIndex, () => ({
        type: 'toolCall',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        input: toolCall.arguments,
      }));
    }
    default:
      return state;
  }
}

export function streamReducer(state: StreamingState, action: StreamAction): StreamingState {
  switch (action.type) {
    case 'start':
      return { isStreaming: true, streamingMessage: null };
    case 'resume':
      return { ...state, isStreaming: true };
    case 'snapshot': {
      if (!action.message || typeof action.message !== 'object') return state;
      const message = normalizeStreamingToolCalls(action.message);
      return message.role === 'assistant'
        ? { isStreaming: true, streamingMessage: message }
        : state;
    }
    case 'delta':
      return applyDelta(state, action.event);
    case 'end':
      return INITIAL_STREAMING_STATE;
    default:
      return state;
  }
}
