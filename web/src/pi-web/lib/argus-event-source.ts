// Argus event source for the donor AgentEventConnection (UI.3b).
// Opens the native-stream SSE endpoint immediately; the server
// resolves the session's latest submit run as soon as one exists
// and replays its bridge RunEvents. Translating into donor event
// shapes happens in handleFrame below.
//
// Live blocks (thinking, text, tool calls) are tracked densely by
// contentIndex so a delta that arrives without its *_start (replay,
// cursor gap, older worker) still produces a valid block instead of
// a sparse-array hole. Thinking is transient only: it is rendered
// live and never accumulated into task output, durable Argus
// events, logs, or exports.
import type { AgentEventSourceLike } from './agent-event-connection.js';
import type { AgentEventLike } from './agent-event-wire.js';

type TrackedBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; toolCallId: string; toolName: string; input: Record<string, unknown> };

export function createArgusEventSource(sessionRef: string, taskId?: string): AgentEventSourceLike {
  let source: EventSource | null = null;
  let messageHandler: ((event: MessageEvent<string>) => void) | null = null;
  let errorHandler: ((event: Event) => void) | null = null;
  let closed = false;
  // agentStarted is per run; messageStarted/blocks are per
  // assistant message. Pi restarts contentIndex at zero for
  // every round (separated by tool execution), so block state
  // must flush on run.message_end instead of spanning the run
  // — otherwise round two overwrites round one at the same
  // indices and the first thinking/tool call is lost.
  let agentStarted = false;
  let messageStarted = false;
  let blocks: TrackedBlock[] = [];
  const seenStarts = new Set<string>();

  const emit = (event: AgentEventLike): void => {
    messageHandler?.({ data: JSON.stringify(event) } as MessageEvent<string>);
  };

  const emitUpdate = (assistantMessageEvent: Record<string, unknown>): void => {
    emit({ type: 'message_update', assistantMessageEvent });
  };

  const ensureStarted = (): void => {
    if (agentStarted) return;
    emit({ type: 'agent_start' });
    agentStarted = true;
  };

  const ensureMessageStarted = (): void => {
    ensureStarted();
    if (messageStarted) return;
    emit({
      type: 'message_start',
      message: { role: 'assistant', content: [], model: '', provider: 'local' },
    });
    messageStarted = true;
  };

  const flushMessage = (): void => {
    if (!messageStarted) return;
    const content = blocks.filter(
      (block) =>
        !(block.type === 'text' && block.text === '') &&
        !(block.type === 'thinking' && block.thinking === ''),
    );
    if (content.length > 0) {
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: content.map((block) =>
            block.type === 'toolCall'
              ? {
                  type: 'toolCall',
                  toolCallId: block.toolCallId,
                  toolName: block.toolName,
                  input: block.input,
                }
              : block,
          ),
          model: '',
          provider: 'local',
        },
      });
    }
    blocks = [];
    seenStarts.clear();
    messageStarted = false;
  };

  const reset = (): void => {
    agentStarted = false;
    messageStarted = false;
    blocks = [];
    seenStarts.clear();
  };

  // Fill gaps densely with an empty text placeholder so a later
  // block at a higher index never leaves an undefined slot.
  const ensureSlot = (index: number): TrackedBlock => {
    while (blocks.length <= index) blocks.push({ type: 'text', text: '' });
    const block = blocks[index] as TrackedBlock;
    return block;
  };

  const contentIndexOf = (payload: Record<string, unknown>): number =>
    typeof payload['contentIndex'] === 'number' && payload['contentIndex'] >= 0
      ? payload['contentIndex']
      : 0;

  const handleFrame = (frame: { type?: string; payload?: Record<string, unknown> }): void => {
    const payload = frame.payload ?? {};
    switch (frame.type) {
      case 'run.started':
        ensureStarted();
        break;
      case 'run.delta': {
        const index = contentIndexOf(payload);
        const phase = typeof payload['phase'] === 'string' ? payload['phase'] : 'delta';
        ensureMessageStarted();
        if (phase === 'start') {
          seenStarts.add(`text:${index}`);
          blocks[index] = { type: 'text', text: '' };
          emitUpdate({ type: 'text_start', contentIndex: index });
        } else if (phase === 'end') {
          const text = typeof payload['text'] === 'string' ? payload['text'] : '';
          const current = ensureSlot(index);
          const finalText = text || (current.type === 'text' ? current.text : '');
          blocks[index] = { type: 'text', text: finalText };
          emitUpdate({ type: 'text_end', contentIndex: index, content: finalText });
        } else {
          const text = typeof payload['text'] === 'string' ? payload['text'] : '';
          if (!text) break;
          if (!seenStarts.has(`text:${index}`)) {
            seenStarts.add(`text:${index}`);
            blocks[index] = { type: 'text', text: '' };
            emitUpdate({ type: 'text_start', contentIndex: index });
          }
          const current = ensureSlot(index);
          blocks[index] = {
            type: 'text',
            text: (current.type === 'text' ? current.text : '') + text,
          };
          emitUpdate({ type: 'text_delta', contentIndex: index, delta: text });
        }
        break;
      }
      case 'run.thinking': {
        const index = contentIndexOf(payload);
        const phase = typeof payload['phase'] === 'string' ? payload['phase'] : 'delta';
        ensureMessageStarted();
        if (phase === 'start') {
          seenStarts.add(`thinking:${index}`);
          blocks[index] = { type: 'thinking', thinking: '' };
          emitUpdate({ type: 'thinking_start', contentIndex: index });
        } else if (phase === 'end') {
          const text = typeof payload['text'] === 'string' ? payload['text'] : '';
          const current = ensureSlot(index);
          const finalText = text || (current.type === 'thinking' ? current.thinking : '');
          blocks[index] = { type: 'thinking', thinking: finalText };
          emitUpdate({ type: 'thinking_end', contentIndex: index, content: finalText });
        } else {
          const text = typeof payload['text'] === 'string' ? payload['text'] : '';
          if (!text) break;
          if (!seenStarts.has(`thinking:${index}`)) {
            seenStarts.add(`thinking:${index}`);
            blocks[index] = { type: 'thinking', thinking: '' };
            emitUpdate({ type: 'thinking_start', contentIndex: index });
          }
          const current = ensureSlot(index);
          blocks[index] = {
            type: 'thinking',
            thinking: (current.type === 'thinking' ? current.thinking : '') + text,
          };
          emitUpdate({ type: 'thinking_delta', contentIndex: index, delta: text });
        }
        break;
      }
      case 'run.toolcall': {
        const index = contentIndexOf(payload);
        ensureMessageStarted();
        if (payload['phase'] === 'start') {
          seenStarts.add(`toolCall:${index}`);
          blocks[index] = {
            type: 'toolCall',
            toolCallId: String(payload['toolCallId'] ?? ''),
            toolName: String(payload['toolName'] ?? ''),
            input: {},
          };
          emitUpdate({
            type: 'toolcall_start',
            contentIndex: index,
            id: String(payload['toolCallId'] ?? ''),
            toolName: String(payload['toolName'] ?? ''),
          });
        } else if (payload['phase'] === 'delta') {
          emitUpdate({
            type: 'toolcall_delta',
            contentIndex: index,
            id: String(payload['toolCallId'] ?? ''),
            toolName: String(payload['toolName'] ?? ''),
            delta: String(payload['delta'] ?? ''),
          });
        } else if (payload['phase'] === 'end') {
          const args =
            typeof payload['args'] === 'object' && payload['args'] !== null
              ? (payload['args'] as Record<string, unknown>)
              : {};
          blocks[index] = {
            type: 'toolCall',
            toolCallId: String(payload['toolCallId'] ?? ''),
            toolName: String(payload['toolName'] ?? ''),
            input: args,
          };
          emitUpdate({
            type: 'toolcall_end',
            contentIndex: index,
            toolCall: {
              type: 'toolCall',
              id: String(payload['toolCallId'] ?? ''),
              name: String(payload['toolName'] ?? ''),
              arguments: args,
            },
          });
        }
        break;
      }
      case 'run.tool_update': {
        emit({
          type: 'tool_execution_update',
          toolCallId: String(payload['toolCallId'] ?? ''),
          toolName: String(payload['toolName'] ?? 'tool'),
          partialResult: payload['partialResult'],
        });
        break;
      }
      case 'run.extension_ui': {
        const request = (payload['request'] ?? {}) as Record<string, unknown>;
        emit({ type: 'extension_ui_request', ...request });
        break;
      }
      case 'run.tool': {
        const toolCallId = String(payload['toolCallId'] ?? '');
        const toolName = String(payload['name'] ?? 'tool');
        if (payload['status'] === 'started') {
          emit({ type: 'tool_execution_start', toolCallId, toolName, args: payload['args'] ?? {} });
        } else if (payload['status'] === 'completed' || payload['status'] === 'failed') {
          emit({
            type: 'tool_execution_end',
            toolCallId,
            toolName,
            isError: payload['status'] === 'failed',
            result: payload['result'],
          });
        }
        break;
      }
      case 'run.message_start':
        ensureMessageStarted();
        break;
      case 'run.message_end':
        flushMessage();
        break;
      case 'run.done':
        // Flush a final round that had no message_end (e.g. an
        // older worker), then settle the run. prompt_done must
        // precede agent_settled: the hook clears rpcPromptPending
        // on prompt_done and suppresses a lone agent_settled while
        // a prompt is pending, so omitting it leaves Send disabled
        // until the 15s reconciliation poll.
        flushMessage();
        emit({ type: 'agent_end' });
        emit({ type: 'prompt_done' });
        emit({ type: 'agent_settled' });
        reset();
        break;
      case 'run.error':
        emit({
          type: 'prompt_error',
          errorMessage: typeof payload['message'] === 'string' ? payload['message'] : 'Run failed',
        });
        emit({ type: 'agent_end' });
        emit({ type: 'prompt_done' });
        emit({ type: 'agent_settled' });
        reset();
        break;
      default:
        break;
    }
  };

  const connect = (): void => {
    if (closed) return;
    source = new EventSource(
      `/v1/native-sessions/${encodeURIComponent(sessionRef)}/stream${taskId ? `?task=${encodeURIComponent(taskId)}` : ''}`,
    );
    source.onopen = () => emit({ type: 'connected' });
    source.addEventListener('event', (event: MessageEvent<string>) => {
      try {
        handleFrame(JSON.parse(event.data) as { type?: string; payload?: Record<string, unknown> });
      } catch {
        // Malformed frames are dropped; history reconciles on settle.
      }
    });
    // A cursor gap means events were lost (e.g. reconnect past a
    // pruned window): drop the partial accumulation so the next
    // delta starts a fresh message instead of corrupting the
    // previous one; settle reconciles from native history.
    source.addEventListener('gap', reset);
    source.addEventListener('error', () => errorHandler?.(new Event('error')));
  };
  connect();

  return {
    get readyState(): number {
      return source?.readyState ?? 0;
    },
    get onmessage() {
      return messageHandler;
    },
    set onmessage(handler: ((event: MessageEvent<string>) => void) | null) {
      messageHandler = handler;
    },
    get onerror() {
      return errorHandler;
    },
    set onerror(handler: ((event: Event) => void) | null) {
      errorHandler = handler;
    },
    close(): void {
      closed = true;
      source?.close();
      source = null;
    },
  };
}
