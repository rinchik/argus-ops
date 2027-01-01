import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArgusEventSource } from './argus-event-source';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, (event: MessageEvent<string>) => void>();
  readyState = 1;
  url: string;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  onopen: (() => void) | null = null;
  addEventListener(name: string, handler: (event: MessageEvent<string>) => void) {
    this.listeners.set(name, handler);
  }
  fire(name: string, data?: unknown) {
    if (name === 'event') {
      this.listeners.get('event')?.({ data: JSON.stringify(data) } as MessageEvent<string>);
    } else if (name === 'gap') {
      this.listeners.get('gap')?.({} as MessageEvent<string>);
    }
  }
  close() {
    this.closed = true;
  }
}

function makeSource(taskId?: string) {
  FakeEventSource.instances = [];
  const source = createArgusEventSource('ns_test', taskId);
  const emitted: Record<string, unknown>[] = [];
  source.onmessage = (event) => emitted.push(JSON.parse(event.data) as Record<string, unknown>);
  const es = FakeEventSource.instances[0] as FakeEventSource;
  return { source, emitted, es };
}

function frame(type: string, payload: Record<string, unknown> = {}) {
  return { type, payload };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('argus-event-source', () => {
  it('emits a snapshot on run.started and ordered thinking/text blocks', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource('task-1');
    es.fire('event', frame('run.started'));
    es.fire('event', frame('run.thinking', { phase: 'start', contentIndex: 0 }));
    es.fire('event', frame('run.thinking', { phase: 'delta', contentIndex: 0, text: 'think' }));
    es.fire('event', frame('run.thinking', { phase: 'end', contentIndex: 0, text: 'think' }));
    es.fire('event', frame('run.delta', { phase: 'start', contentIndex: 1 }));
    es.fire('event', frame('run.delta', { phase: 'delta', contentIndex: 1, text: 'answer' }));
    es.fire('event', frame('run.done'));
    expect(emitted[0]).toEqual({ type: 'agent_start' });
    expect(emitted[1]).toMatchObject({ type: 'message_start' });
    const updates = emitted
      .filter((e) => e.type === 'message_update')
      .map((e) => (e['assistantMessageEvent'] as Record<string, unknown>)['type']);
    expect(updates).toEqual([
      'thinking_start',
      'thinking_delta',
      'thinking_end',
      'text_start',
      'text_delta',
    ]);
    const end = emitted.find((e) => e.type === 'message_end');
    expect(end).toMatchObject({
      message: {
        content: [
          { type: 'thinking', thinking: 'think' },
          { type: 'text', text: 'answer' },
        ],
      },
    });
  });

  it('synthesizes a start for an orphan delta and preserves a tool at index 1', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource();
    es.fire(
      'event',
      frame('run.thinking', { phase: 'delta', contentIndex: 0, text: 'live think' }),
    );
    es.fire(
      'event',
      frame('run.toolcall', {
        phase: 'start',
        contentIndex: 1,
        toolCallId: 'tc-9',
        toolName: 'bash',
      }),
    );
    const updates = emitted
      .filter((e) => e.type === 'message_update')
      .map((e) => (e['assistantMessageEvent'] as Record<string, unknown>)['type']);
    expect(updates).toEqual(['thinking_start', 'thinking_delta', 'toolcall_start']);
  });

  it('legacy delta without phase still streams at its contentIndex', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource();
    es.fire('event', frame('run.delta', { contentIndex: 1, text: 'second block' }));
    const updates = emitted.filter((e) => e.type === 'message_update');
    expect(updates[0]).toMatchObject({
      assistantMessageEvent: { type: 'text_start', contentIndex: 1 },
    });
    expect(updates[1]).toMatchObject({
      assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'second block' },
    });
  });

  it('gap resets partial blocks so the next delta starts fresh', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource();
    es.fire('event', frame('run.delta', { phase: 'delta', contentIndex: 0, text: 'old' }));
    es.fire('gap');
    emitted.length = 0;
    es.fire('event', frame('run.delta', { phase: 'delta', contentIndex: 0, text: 'new' }));
    const updates = emitted.filter((e) => e.type === 'message_update');
    expect(updates[0]).toMatchObject({
      assistantMessageEvent: { type: 'text_start', contentIndex: 0 },
    });
  });

  it('preserves two assistant rounds reusing indices 0/1 around a tool', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource('task-2');
    es.fire('event', frame('run.started'));
    // Round 1: thinking at 0, tool call at 1.
    es.fire('event', frame('run.message_start'));
    es.fire('event', frame('run.thinking', { phase: 'start', contentIndex: 0 }));
    es.fire(
      'event',
      frame('run.thinking', { phase: 'delta', contentIndex: 0, text: 'round-one think' }),
    );
    es.fire(
      'event',
      frame('run.thinking', { phase: 'end', contentIndex: 0, text: 'round-one think' }),
    );
    es.fire(
      'event',
      frame('run.toolcall', {
        phase: 'start',
        contentIndex: 1,
        toolCallId: 'tc-1',
        toolName: 'bash',
      }),
    );
    es.fire(
      'event',
      frame('run.toolcall', {
        phase: 'end',
        contentIndex: 1,
        toolCallId: 'tc-1',
        toolName: 'bash',
        args: { command: 'ls' },
      }),
    );
    es.fire('event', frame('run.message_end'));
    // Tool result is matched by call id, not by position.
    es.fire(
      'event',
      frame('run.tool', {
        toolCallId: 'tc-1',
        name: 'bash',
        status: 'completed',
        result: { content: [{ type: 'text', text: 'ok' }] },
      }),
    );
    // Round 2 reuses indices 0 and 1.
    es.fire('event', frame('run.message_start'));
    es.fire(
      'event',
      frame('run.thinking', { phase: 'delta', contentIndex: 0, text: 'round-two think' }),
    );
    es.fire('event', frame('run.delta', { phase: 'delta', contentIndex: 1, text: 'final answer' }));
    es.fire('event', frame('run.done'));

    const ends = emitted.filter((e) => e.type === 'message_end');
    expect(ends).toHaveLength(2);
    expect(ends[0]).toMatchObject({
      message: {
        content: [
          { type: 'thinking', thinking: 'round-one think' },
          { type: 'toolCall', toolCallId: 'tc-1', toolName: 'bash', input: { command: 'ls' } },
        ],
      },
    });
    expect(ends[1]).toMatchObject({
      message: {
        content: [
          { type: 'thinking', thinking: 'round-two think' },
          { type: 'text', text: 'final answer' },
        ],
      },
    });
    expect(emitted.filter((e) => e.type === 'agent_start')).toHaveLength(1);
    expect(emitted.filter((e) => e.type === 'message_start')).toHaveLength(2);
    expect(emitted.find((e) => e.type === 'tool_execution_end')).toMatchObject({
      toolCallId: 'tc-1',
      isError: false,
    });
  });

  it('flips parallel tool results by call id regardless of order', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource();
    es.fire(
      'event',
      frame('run.toolcall', {
        phase: 'end',
        contentIndex: 0,
        toolCallId: 'a',
        toolName: 'read',
        args: {},
      }),
    );
    es.fire(
      'event',
      frame('run.toolcall', {
        phase: 'end',
        contentIndex: 1,
        toolCallId: 'b',
        toolName: 'bash',
        args: {},
      }),
    );
    es.fire(
      'event',
      frame('run.tool', { toolCallId: 'b', name: 'bash', status: 'failed', result: {} }),
    );
    es.fire(
      'event',
      frame('run.tool', { toolCallId: 'a', name: 'read', status: 'completed', result: {} }),
    );
    const results = emitted.filter((e) => e.type === 'tool_execution_end');
    expect(results).toEqual([
      expect.objectContaining({ toolCallId: 'b', isError: true }),
      expect.objectContaining({ toolCallId: 'a', isError: false }),
    ]);
  });

  it('emits prompt_done before agent_settled on run.done so the composer settles immediately', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource('task-settle');
    es.fire('event', frame('run.started'));
    es.fire('event', frame('run.delta', { phase: 'delta', contentIndex: 0, text: 'answer' }));
    es.fire('event', frame('run.done'));
    const tail = emitted.slice(-3).map((e) => e.type);
    expect(tail).toEqual(['agent_end', 'prompt_done', 'agent_settled']);
  });

  it('emits prompt_done before agent_settled on run.error', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { emitted, es } = makeSource('task-error');
    es.fire('event', frame('run.started'));
    es.fire('event', frame('run.error', { message: 'boom' }));
    expect(emitted.map((e) => e.type)).toEqual([
      'agent_start',
      'prompt_error',
      'agent_end',
      'prompt_done',
      'agent_settled',
    ]);
  });

  it('pins the stream to the task in the URL', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const { es } = makeSource('task-42');
    expect(es.url).toContain('/v1/native-sessions/ns_test/stream?task=task-42');
  });
});
