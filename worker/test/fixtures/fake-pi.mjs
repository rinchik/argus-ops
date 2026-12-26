// Synthetic Pi RPC stand-in for worker adapter tests (04.1).
// Reads LF-delimited JSON commands on stdin, answers get_state,
// and for prompt emits a delta containing U+2028 (which must
// NOT split framing) split across two writes, then settles.
import { createInterface } from 'node:readline';

const rl = createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch {
    return;
  }
  if (cmd.type === 'get_state') {
    process.stdout.write(
      JSON.stringify({ type: 'response', success: true, sessionId: 'synthetic-session-1' }) + '\n',
    );
  } else if (cmd.type === 'prompt') {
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
      process.stdout.write(
        JSON.stringify({ type: 'response', success: true, sessionId: 'synthetic-session-1' }) +
          '\n',
      );
      process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
    }, 10);
  } else if (cmd.type === 'abort') {
    process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
  }
});
