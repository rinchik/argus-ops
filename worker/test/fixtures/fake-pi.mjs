// Synthetic Pi RPC stand-in for worker adapter tests (04.1).
// Speaks the documented pinned protocol: every command carries an
// optional id, responses echo it with `command`, `success`, and
// `data`. Reads LF-delimited JSON on stdin (node readline is only
// used here by the fixture itself; the client under test frames
// LF-only, which is what is being verified).
import { createInterface } from 'node:readline';

const rl = createInterface({ input: process.stdin, terminal: false });

function respond(cmd, data, success = true) {
  process.stdout.write(
    JSON.stringify({
      ...(cmd.id ? { id: cmd.id } : {}),
      type: 'response',
      command: cmd.type,
      success,
      ...(success ? { data } : { error: 'synthetic failure' }),
    }) + '\n',
  );
}

rl.on('line', (line) => {
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch {
    return;
  }
  switch (cmd.type) {
    case 'get_state':
      respond(cmd, {
        sessionId: 'synthetic-session-1',
        sessionFile: '/fake/session.jsonl',
        model: { provider: 'synthetic-local', id: 'local-1', baseUrl: 'http://127.0.0.1:11434/v1' },
      });
      break;
    case 'new_session':
      respond(cmd, { cancelled: false });
      break;
    case 'switch_session':
      respond(cmd, { cancelled: false });
      break;
    case 'set_model':
      respond(cmd, { provider: cmd.provider, id: cmd.modelId });
      break;
    case 'clear_queue':
      respond(cmd, { steering: [], followUp: [] });
      break;
    case 'prompt': {
      if (cmd.message.includes('[read]')) {
        process.stdout.write(
          JSON.stringify({
            type: 'tool_execution_start',
            toolCallId: 'tc-read',
            toolName: 'read',
            args: { path: 'README.md' },
          }) + '\n',
        );
      } else if (cmd.message.includes('[tool]')) {
        process.stdout.write(
          JSON.stringify({
            type: 'tool_execution_start',
            toolCallId: 'tc-bash',
            toolName: 'bash',
            args: { command: 'echo hi' },
          }) + '\n',
        );
      }
      const delta = JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'line-one\u2028line-two' },
      });
      // Split the record across two writes: LF-only framing must
      // reassemble it, and U+2028 must survive intact.
      process.stdout.write(delta.slice(0, 20));
      setTimeout(() => {
        process.stdout.write(delta.slice(20) + '\n');
        // A thinking delta must never surface as run.delta.
        process.stdout.write(
          JSON.stringify({
            type: 'message_update',
            assistantMessageEvent: { type: 'thinking_delta', delta: 'secret thought' },
          }) + '\n',
        );
        respond(cmd, { disposition: 'started' });
        process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
      }, 10);
      break;
    }
    case 'abort':
      respond(cmd, {});
      process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
      break;
    default:
      respond(cmd, {}, false);
  }
});
