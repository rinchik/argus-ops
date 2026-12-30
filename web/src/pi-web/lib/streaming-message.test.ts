import { describe, expect, it } from 'vitest';
import { INITIAL_STREAMING_STATE, streamReducer } from './streaming-message';
import { isEmptyThinkingBlock, getDisplayableAssistantBlocks } from './message-display';
import { sanitizeAssistantContent } from './normalize';

function start() {
  // Real flows snapshot an empty assistant message before deltas;
  // `start` alone leaves streamingMessage null by design.
  const started = streamReducer(INITIAL_STREAMING_STATE, { type: 'start' });
  return streamReducer(started, {
    type: 'snapshot',
    message: { role: 'assistant', content: [], model: '', provider: 'local' },
  });
}

describe('streamReducer sparse content indices', () => {
  it('toolcall_start at index 1 after a missing thinking block stays dense', () => {
    let state = start();
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'toolcall_start', contentIndex: 1, id: 'tc-1', toolName: 'bash' },
    });
    expect(state.streamingMessage?.content).toHaveLength(2);
    expect(state.streamingMessage?.content[0]).toBeDefined();
    expect(state.streamingMessage?.content[1]).toMatchObject({
      type: 'toolCall',
      toolCallId: 'tc-1',
      toolName: 'bash',
    });
    // A later spread / render pass must not see undefined holes.
    expect([...(state.streamingMessage?.content ?? [])].every((b) => b !== undefined)).toBe(true);
  });

  it('thinking_delta without a start creates the thinking block instead of dropping it', () => {
    let state = start();
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'thinking_delta', contentIndex: 0, delta: 'reasoning ' },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'thinking_delta', contentIndex: 0, delta: 'continues' },
    });
    expect(state.streamingMessage?.content[0]).toEqual({
      type: 'thinking',
      thinking: 'reasoning continues',
    });
  });

  it('text_delta at index 1 preserves a prior thinking block and order', () => {
    let state = start();
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'thinking_start', contentIndex: 0 },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'thinking_delta', contentIndex: 0, delta: 'think' },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'text_start', contentIndex: 1 },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'text_delta', contentIndex: 1, delta: 'answer' },
    });
    expect(state.streamingMessage?.content).toEqual([
      { type: 'thinking', thinking: 'think' },
      { type: 'text', text: 'answer' },
    ]);
  });

  it('second tool round at a new index keeps both tool calls', () => {
    let state = start();
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'toolcall_start', contentIndex: 0, id: 'tc-a', toolName: 'read' },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: {
        type: 'toolcall_end',
        contentIndex: 0,
        toolCall: { id: 'tc-a', name: 'read', arguments: { path: 'a' } },
      },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'thinking_start', contentIndex: 1 },
    });
    state = streamReducer(state, {
      type: 'delta',
      event: { type: 'toolcall_start', contentIndex: 2, id: 'tc-b', toolName: 'bash' },
    });
    expect(state.streamingMessage?.content.map((b) => b.type)).toEqual([
      'toolCall',
      'thinking',
      'toolCall',
    ]);
    expect(state.streamingMessage?.content[2]).toMatchObject({ toolCallId: 'tc-b' });
  });

  it('snapshot sanitizes undefined holes instead of crashing the renderer', () => {
    // Sparse JS array: hole at index 1, malformed block at index 2.
    const sparseContent = [{ type: 'text', text: 'ok' }, undefined, { type: 'nope' }] as never[];
    const state = streamReducer(INITIAL_STREAMING_STATE, {
      type: 'snapshot',
      message: { role: 'assistant', content: sparseContent } as never,
    });
    expect(state.streamingMessage?.content).toEqual([{ type: 'text', text: 'ok' }]);
  });
});

describe('display guards', () => {
  it('isEmptyThinkingBlock tolerates undefined and non-object blocks', () => {
    expect(isEmptyThinkingBlock(undefined as never)).toBe(true);
    expect(isEmptyThinkingBlock(null as never)).toBe(true);
    expect(isEmptyThinkingBlock({} as never)).toBe(false);
    expect(isEmptyThinkingBlock({ type: 'thinking', thinking: '  ' })).toBe(true);
    expect(isEmptyThinkingBlock({ type: 'thinking', thinking: 'x' })).toBe(false);
  });

  it('getDisplayableAssistantBlocks drops holes and empty thinking', () => {
    const blocks = getDisplayableAssistantBlocks({
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '' },
        undefined,
        { type: 'text', text: 'hi' },
      ] as never,
    } as never);
    expect(blocks).toEqual([{ type: 'text', text: 'hi' }]);
  });

  it('sanitizeAssistantContent drops unknown and hole blocks', () => {
    expect(
      sanitizeAssistantContent([{ type: 'text', text: 'a' }, undefined, { type: 'bogus' }, null]),
    ).toEqual([{ type: 'text', text: 'a' }]);
  });
});
