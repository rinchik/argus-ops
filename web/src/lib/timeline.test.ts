import { describe, expect, it } from 'vitest';
import { buildTimeline, messageText, toolResultText } from './timeline.js';
import type { ExecutionEvent } from '../api/types.js';

let seq = 0;
const ev = (event_type: string, payload: Record<string, unknown>): ExecutionEvent => ({
  id: ++seq,
  execution_id: 'exec-1',
  seq,
  event_type,
  payload: JSON.stringify(payload),
  created_at: '2026-01-01T00:00:00.000Z',
});

describe('timeline reconstruction', () => {
  it('coalesces text deltas into one assistant message', () => {
    const entries = buildTimeline([
      ev('message_update', { assistantMessageEvent: { type: 'text_delta', delta: 'Hel' } }),
      ev('message_update', { assistantMessageEvent: { type: 'text_delta', delta: 'lo' } }),
      ev('message_end', {
        message: { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] },
      }),
    ]);
    const assistants = entries.filter((e) => e.kind === 'assistant');
    expect(assistants).toHaveLength(1);
    expect(assistants[0]?.text).toBe('Hello');
    expect(assistants[0]?.origin).toBe('model');
  });

  it('keeps reasoning collapsed by default and separate from text', () => {
    const entries = buildTimeline([
      ev('message_update', { assistantMessageEvent: { type: 'thinking_delta', delta: 'hmm' } }),
      ev('message_update', { assistantMessageEvent: { type: 'text_delta', delta: 'answer' } }),
    ]);
    const reasoning = entries.find((e) => e.kind === 'reasoning');
    expect(reasoning?.collapsedByDefault).toBe(true);
    expect(reasoning?.text).toBe('hmm');
    expect(entries.find((e) => e.kind === 'assistant')?.text).toBe('answer');
  });

  it('distinguishes model tool requests from actual tool results', () => {
    const entries = buildTimeline([
      ev('message_update', {
        assistantMessageEvent: {
          type: 'toolcall_end',
          toolCall: { id: 'c1', name: 'ls', arguments: { path: '.' } },
        },
      }),
      ev('tool_execution_start', { toolCallId: 'c1', toolName: 'ls', args: { path: '.' } }),
      ev('tool_execution_end', {
        toolCallId: 'c1',
        toolName: 'ls',
        result: { content: [{ type: 'text', text: 'a.txt' }] },
        isError: false,
        durationMs: 12,
      }),
    ]);
    const call = entries.find((e) => e.kind === 'tool-call');
    expect(call?.origin).toBe('model');
    const result = entries.find((e) => e.kind === 'tool-end');
    expect(result?.origin).toBe('tool');
    expect(result?.text).toBe('a.txt');
    expect(result?.durationMs).toBe(12);
  });

  it('records lifecycle and errors, and user messages once', () => {
    const entries = buildTimeline([
      ev('agent_start', {}),
      ev('message_start', { message: { role: 'user', content: 'hi' } }),
      ev('message_end', { message: { role: 'user', content: 'hi' } }),
      ev('message_update', { assistantMessageEvent: { type: 'error', error: 'boom' } }),
      ev('agent_settled', { aborted: false }),
    ]);
    expect(entries.filter((e) => e.kind === 'user')).toHaveLength(1);
    expect(entries.some((e) => e.kind === 'error' && e.text === 'boom')).toBe(true);
    expect(entries.some((e) => e.title === 'Agent settled')).toBe(true);
  });

  it('helpers extract message text and tool result text', () => {
    expect(messageText({ role: 'assistant', content: [{ type: 'text', text: 'x' }] })).toBe('x');
    expect(toolResultText({ result: { content: [{ type: 'text', text: 'out' }] } })).toBe('out');
    expect(toolResultText({})).toBeNull();
  });
});
