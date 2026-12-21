// Mock Pi RPC process for automated tests.
//
// Speaks the Pi RPC JSONL protocol (strict LF framing) for a scripted set of
// scenarios selected by MOCK_PI_SCENARIO. It never touches a real LLM,
// Discord, or network. Scenario list:
//
//   complete (default): prompt -> streamed assistant text -> agent_settled
//   tools:              prompt -> tool call + tool execution events -> settled
//   hang:               prompt -> streaming starts and never settles until abort
//   crash:              prompt accepted, then the process exits(1)
//   crash-once:         crashes on the first prompt, then behaves as 'complete'
//                       (requires MOCK_PI_MARKER file path for cross-restart state)
//   error:              prompt -> provider error event -> settled (no text)
//
// All other commands (get_state, new_session, abort) behave plausibly.

import { existsSync, writeFileSync } from 'node:fs';

const scenario = process.env.MOCK_PI_SCENARIO ?? 'complete';

let sessionId = 'mock-session-0';
let sessionCounter = 0;
let streaming = false;
let messageCount = 0;
let buffer = '';

function send(record) {
  process.stdout.write(JSON.stringify(record) + '\n');
}

function respond(id, command, data, error) {
  const record = { id, type: 'response', command };
  if (error !== undefined) {
    record.success = false;
    record.error = error;
  } else {
    record.success = true;
    if (data !== undefined) record.data = data;
  }
  send(record);
}

function runComplete(promptText) {
  send({ type: 'agent_start' });
  send({ type: 'turn_start' });
  send({
    type: 'message_start',
    message: { role: 'user', content: promptText, timestamp: Date.now() },
  });
  send({
    type: 'message_end',
    message: { role: 'user', content: promptText, timestamp: Date.now() },
  });
  send({
    type: 'message_start',
    message: { role: 'assistant', content: [], stopReason: 'pending' },
  });
  const fullText = `mock answer for: ${promptText}`;
  const chunks = fullText.match(/.{1,12}/gs) ?? [fullText];
  let delay = 0;
  chunks.forEach((chunk, index) => {
    setTimeout(() => {
      send({
        type: 'message_update',
        usage: {
          input: 10,
          output: index + 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 10 + index + 1,
        },
        assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: chunk },
      });
      if (index === chunks.length - 1) {
        setTimeout(() => {
          const message = {
            role: 'assistant',
            content: [{ type: 'text', text: fullText }],
            stopReason: 'stop',
            timestamp: Date.now(),
          };
          send({ type: 'message_end', message });
          send({ type: 'turn_end', message, toolResults: [] });
          send({ type: 'agent_end', messages: [message], willRetry: false });
          send({ type: 'agent_settled', aborted: false });
          streaming = false;
          messageCount += 1;
        }, 5);
      }
    }, delay);
    delay += 5;
  });
}

function runTools(promptText) {
  send({ type: 'agent_start' });
  send({ type: 'turn_start' });
  send({
    type: 'message_start',
    message: { role: 'assistant', content: [], stopReason: 'pending' },
  });
  send({
    type: 'message_update',
    usage: { input: 5, output: 1 },
    assistantMessageEvent: {
      type: 'toolcall_start',
      contentIndex: 0,
      id: 'call_mock_1',
      toolName: 'bash',
    },
  });
  send({
    type: 'message_update',
    usage: { input: 5, output: 2 },
    assistantMessageEvent: {
      type: 'toolcall_end',
      contentIndex: 0,
      toolCall: {
        type: 'toolCall',
        id: 'call_mock_1',
        name: 'bash',
        arguments: { command: 'uptime' },
      },
    },
  });
  send({ type: 'message_end', message: { role: 'assistant', content: [], stopReason: 'toolUse' } });
  send({
    type: 'tool_execution_start',
    toolCallId: 'call_mock_1',
    toolName: 'bash',
    args: { command: 'uptime' },
  });
  setTimeout(() => {
    send({
      type: 'tool_execution_end',
      toolCallId: 'call_mock_1',
      toolName: 'bash',
      result: { content: [{ type: 'text', text: 'mock tool output' }], details: {} },
      isError: false,
      durationMs: 12,
    });
    const message = {
      role: 'assistant',
      content: [{ type: 'text', text: `tool done: ${promptText}` }],
      stopReason: 'stop',
    };
    send({ type: 'message_end', message });
    send({ type: 'agent_end', messages: [message], willRetry: false });
    send({ type: 'agent_settled', aborted: false });
    streaming = false;
    messageCount += 1;
  }, 20);
}

function runHang() {
  send({ type: 'agent_start' });
  send({
    type: 'message_start',
    message: { role: 'assistant', content: [], stopReason: 'pending' },
  });
  send({
    type: 'message_update',
    usage: { input: 3, output: 1 },
    assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'thinking…' },
  });
  // Never settles on its own; the abort command ends it.
}

function runError() {
  send({ type: 'agent_start' });
  send({
    type: 'message_start',
    message: { role: 'assistant', content: [], stopReason: 'pending' },
  });
  send({
    type: 'message_update',
    usage: { input: 1, output: 0 },
    assistantMessageEvent: {
      type: 'error',
      reason: 'provider_error',
      error: 'mock provider failure',
    },
  });
  send({ type: 'agent_end', messages: [], willRetry: false });
  send({ type: 'agent_settled', aborted: false });
  streaming = false;
}

function handleCommand(record) {
  const { id, type } = record;
  switch (type) {
    case 'get_commands':
      respond(id, 'get_commands', { commands: [] });
      break;
    case 'get_available_models':
      respond(id, 'get_available_models', { models: [] });
      break;
    case 'get_state':
      respond(id, 'get_state', {
        sessionId,
        isStreaming: streaming,
        messageCount,
        pendingMessageCount: 0,
      });
      break;
    case 'new_session':
      sessionCounter += 1;
      sessionId = `mock-session-${sessionCounter}`;
      streaming = false;
      messageCount = 0;
      respond(id, 'new_session', { cancelled: false });
      break;
    case 'prompt': {
      if (streaming && record.streamingBehavior === undefined) {
        respond(id, 'prompt', undefined, 'agent is busy streaming; specify streamingBehavior');
        return;
      }
      respond(id, 'prompt', { disposition: 'started' });
      const promptText = typeof record.message === 'string' ? record.message : '';
      setTimeout(() => {
        streaming = true;
        switch (scenario) {
          case 'complete':
            runComplete(promptText);
            break;
          case 'tools':
            runTools(promptText);
            break;
          case 'hang':
            runHang();
            break;
          case 'crash':
            setTimeout(() => process.exit(1), 150);
            break;
          case 'crash-once': {
            const marker = process.env.MOCK_PI_MARKER;
            if (marker && existsSync(marker)) {
              runComplete(promptText);
            } else {
              if (marker) writeFileSync(marker, 'crashed');
              setTimeout(() => process.exit(1), 150);
            }
            break;
          }
          case 'error':
            runError();
            break;
          default:
            runComplete(promptText);
        }
      }, 5);
      break;
    }
    case 'abort':
      if (streaming) {
        streaming = false;
        send({ type: 'agent_settled', aborted: true });
      }
      respond(id, 'abort', {});
      break;
    case 'get_messages':
      respond(id, 'get_messages', { messages: [] });
      break;
    default:
      respond(id, type ?? 'unknown', undefined, `unknown command: ${type}`);
      break;
  }
}

process.stdin.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let index = buffer.indexOf('\n');
  while (index !== -1) {
    const line = buffer.slice(0, index).replace(/\r$/, '');
    buffer = buffer.slice(index + 1);
    if (line.length > 0) {
      try {
        handleCommand(JSON.parse(line));
      } catch {
        // Malformed input: the real Pi would answer with a parse error.
        send({
          type: 'response',
          command: 'parse',
          success: false,
          error: 'Failed to parse command',
        });
      }
    }
    index = buffer.indexOf('\n');
  }
});

process.stdin.on('end', () => {
  // Orderly shutdown request; nothing pending in the mock.
  process.exit(0);
});

process.on('SIGTERM', () => process.exit(0));
