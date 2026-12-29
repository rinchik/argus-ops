// Argus event source for the donor AgentEventConnection (UI.3b).
// Opens the native-stream SSE endpoint immediately; the server
// resolves the session's latest submit run as soon as one exists
// and replays its bridge RunEvents. Translating into donor event
// shapes happens in handleFrame below.
import type { AgentEventSourceLike } from './agent-event-connection.js';
import type { AgentEventLike } from './agent-event-wire.js';

export function createArgusEventSource(sessionRef: string, taskId?: string): AgentEventSourceLike {
  let source: EventSource | null = null;
  let messageHandler: ((event: MessageEvent<string>) => void) | null = null;
  let errorHandler: ((event: Event) => void) | null = null;
  let closed = false;
  let accumulated = '';
  let started = false;

  const emit = (event: AgentEventLike): void => {
    messageHandler?.({ data: JSON.stringify(event) } as MessageEvent<string>);
  };

  const handleFrame = (frame: { type?: string; payload?: Record<string, unknown> }): void => {
    const payload = frame.payload ?? {};
    switch (frame.type) {
      case 'run.started':
        emit({ type: 'agent_start' });
        started = true;
        break;
      case 'run.delta': {
        if (!started) {
          emit({ type: 'agent_start' });
          emit({
            type: 'message_start',
            message: { role: 'assistant', content: [], model: '', provider: 'local' },
          });
          started = true;
        }
        const text = typeof payload['text'] === 'string' ? payload['text'] : '';
        if (!text) break;
        if (!accumulated) {
          emit({
            type: 'message_update',
            assistantMessageEvent: { type: 'text_start', contentIndex: 0 },
          });
        }
        accumulated += text;
        emit({
          type: 'message_update',
          assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text },
        });
        break;
      }
      case 'run.thinking': {
        if (!started) {
          emit({ type: 'agent_start' });
          emit({
            type: 'message_start',
            message: { role: 'assistant', content: [], model: '', provider: 'local' },
          });
          started = true;
        }
        const text = typeof payload['text'] === 'string' ? payload['text'] : '';
        if (!text) break;
        emit({
          type: 'message_update',
          assistantMessageEvent: {
            type: 'thinking_delta',
            contentIndex: typeof payload['contentIndex'] === 'number' ? payload['contentIndex'] : 0,
            delta: text,
          },
        });
        break;
      }
      case 'run.toolcall': {
        const contentIndex =
          typeof payload['contentIndex'] === 'number' ? payload['contentIndex'] : 0;
        if (payload['phase'] === 'start') {
          emit({
            type: 'message_update',
            assistantMessageEvent: {
              type: 'toolcall_start',
              contentIndex,
              id: String(payload['toolCallId'] ?? ''),
              toolName: String(payload['toolName'] ?? ''),
            },
          });
        } else if (payload['phase'] === 'delta') {
          emit({
            type: 'message_update',
            assistantMessageEvent: {
              type: 'toolcall_delta',
              contentIndex,
              delta: String(payload['delta'] ?? ''),
            },
          });
        } else if (payload['phase'] === 'end') {
          emit({
            type: 'message_update',
            assistantMessageEvent: {
              type: 'toolcall_end',
              contentIndex,
              toolCall: {
                type: 'toolCall',
                id: String(payload['toolCallId'] ?? ''),
                name: String(payload['toolName'] ?? ''),
                arguments: payload['args'] ?? {},
              },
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
      case 'run.done':
        if (started && accumulated) {
          emit({
            type: 'message_end',
            message: {
              role: 'assistant',
              content: [{ type: 'text', text: accumulated }],
              model: '',
              provider: 'local',
            },
          });
        }
        emit({ type: 'agent_end' });
        emit({ type: 'agent_settled' });
        accumulated = '';
        started = false;
        break;
      case 'run.error':
        emit({
          type: 'prompt_error',
          errorMessage: typeof payload['message'] === 'string' ? payload['message'] : 'Run failed',
        });
        emit({ type: 'agent_end' });
        emit({ type: 'agent_settled' });
        accumulated = '';
        started = false;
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
    source.addEventListener('gap', () => {
      accumulated = '';
      started = false;
    });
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
