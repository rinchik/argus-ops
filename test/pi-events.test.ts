import { describe, expect, it } from 'vitest';
import {
  assistantReasoning,
  assistantText,
  finalAssistantText,
  imageBlocksOf,
  isCommandResponse,
  isSessionEvent,
  streamErrorOf,
  textDelta,
  thinkingDelta,
  toolCallOf,
  toolExecutionEnd,
  usageOf,
} from '../src/pi/events.js';

describe('event classifiers', () => {
  it('distinguishes session events from command responses', () => {
    expect(isSessionEvent({ type: 'agent_start' })).toBe(true);
    expect(isSessionEvent({ type: 'response', command: 'get_state', success: true })).toBe(false);
    expect(isCommandResponse({ type: 'response', command: 'prompt', success: true })).toBe(true);
    expect(isSessionEvent('nonsense')).toBe(false);
    expect(isSessionEvent(null)).toBe(false);
  });
});

describe('stream extractors', () => {
  it('extracts text deltas', () => {
    expect(
      textDelta({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'hi' },
      }),
    ).toBe('hi');
    expect(
      textDelta({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta', delta: 'hi' },
      }),
    ).toBeNull();
    expect(textDelta({ type: 'agent_start' })).toBeNull();
  });

  it('extracts thinking deltas (reasoning)', () => {
    expect(
      thinkingDelta({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta', delta: 'r' },
      }),
    ).toBe('r');
  });

  it('extracts cumulative usage when present', () => {
    expect(usageOf({ type: 'message_update', usage: { input: 5, output: 2 } })).toEqual({
      input: 5,
      output: 2,
    });
    expect(usageOf({ type: 'agent_start' })).toBeNull();
  });

  it('extracts tool calls from toolcall_end updates', () => {
    const event = {
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_end',
        toolCall: { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } },
      },
    };
    expect(toolCallOf(event)).toEqual({ id: 'c1', name: 'bash', args: { command: 'ls' } });
    expect(toolCallOf({ type: 'agent_start' })).toBeNull();
  });

  it('extracts tool execution end events', () => {
    const event = {
      type: 'tool_execution_end',
      toolCallId: 'c1',
      toolName: 'bash',
      result: {},
      isError: false,
      durationMs: 10,
    };
    expect(toolExecutionEnd(event)).toEqual({
      toolCallId: 'c1',
      toolName: 'bash',
      isError: false,
      durationMs: 10,
    });
    expect(toolExecutionEnd({ type: 'agent_start' })).toBeNull();
  });

  it('extracts stream errors', () => {
    expect(
      streamErrorOf({
        type: 'message_update',
        assistantMessageEvent: { type: 'error', error: 'boom' },
      }),
    ).toBe('boom');
  });
});

describe('message extractors', () => {
  it('extracts assistant text from message_end', () => {
    const event = {
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' },
        ],
      },
    };
    expect(finalAssistantText(event)).toBe('ab');
    expect(
      finalAssistantText({ type: 'message_end', message: { role: 'user', content: 'x' } }),
    ).toBeNull();
  });

  it('joins text and reasoning blocks of completed messages', () => {
    const message = {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'internal reasoning' },
        { type: 'text', text: 'visible answer' },
      ],
    };
    expect(assistantText(message)).toBe('visible answer');
    expect(assistantReasoning(message)).toBe('internal reasoning');
  });

  it('handles plain-string user content without throwing', () => {
    expect(assistantText({ role: 'user', content: 'plain' })).toBeNull();
  });

  it('extracts flat and nested image blocks from assistant messages', () => {
    expect(
      imageBlocksOf({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'here' },
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
            {
              type: 'image',
              source: { type: 'base64', data: 'BBBB', media_type: 'image/jpeg' },
            },
            { type: 'image', data: 42 },
          ],
        },
      }),
    ).toEqual([
      { data: 'AAAA', mimeType: 'image/png' },
      { data: 'BBBB', mimeType: 'image/jpeg' },
    ]);
  });

  it('extracts images from tool results and ignores text-only events', () => {
    expect(
      imageBlocksOf({
        type: 'tool_execution_end',
        result: { content: [{ type: 'image', data: 'CCCC', mimeType: 'image/webp' }] },
      }),
    ).toEqual([{ data: 'CCCC', mimeType: 'image/webp' }]);
    expect(imageBlocksOf({ type: 'agent_start' })).toEqual([]);
  });
});
