// Synthetic Pi RPC stand-in for worker adapter tests (04.1).
// Speaks the documented pinned protocol: every command carries an
// optional id, responses echo it with `command`, `success`, and
// `data`. Reads LF-delimited JSON on stdin (node readline is only
// used here by the fixture itself; the client under test frames
// LF-only, which is what is being verified).
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const rl = createInterface({ input: process.stdin, terminal: false });
let thinkingLevel = 'off';

// Test seam: report which skill credentials the child env carried,
// plus a canary that must never be forwarded.
if (process.env.FAKE_PI_ENV_DUMP) {
  writeFileSync(
    process.env.FAKE_PI_ENV_DUMP,
    JSON.stringify({
      PIHOLE_BASE_URL: process.env.PIHOLE_BASE_URL ?? null,
      PIHOLE_APP_PASSWORD: process.env.PIHOLE_APP_PASSWORD ?? null,
      PIHOLE_INSECURE_TLS: process.env.PIHOLE_INSECURE_TLS ?? null,
      LEAKED: process.env.ARGUS_TEST_LEAK ?? null,
    }),
  );
}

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
  if (process.env.FAKE_PI_LOG) {
    try {
      appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify(JSON.parse(line)) + '\n');
    } catch {}
  }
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
        thinkingLevel,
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
      // Changing model resets the thinking level in real Pi.
      thinkingLevel = 'off';
      respond(cmd, { provider: cmd.provider, id: cmd.modelId });
      break;
    case 'clear_queue':
      respond(cmd, { steering: [], followUp: [] });
      break;
    case 'prompt': {
      // First reply creates its own JSONL (outside reloadable
      // module state): the file appears on disk after the
      // first prompt, as with real Pi, so the next turn must
      // reconcile instead of reload-switching.
      if (process.env.FAKE_PI_SESSION_DIR) {
        const file = join(process.env.FAKE_PI_SESSION_DIR, 'synthetic-session-1.jsonl');
        if (!existsSync(file)) {
          mkdirSync(process.env.FAKE_PI_SESSION_DIR, { recursive: true });
          writeFileSync(
            file,
            JSON.stringify({
              type: 'session',
              version: 3,
              id: 'synthetic-session-1',
              cwd: process.env.FAKE_PI_CWD ?? process.cwd(),
              timestamp: new Date().toISOString(),
            }) + '\n',
          );
        }
      }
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
      const emitUpdate = (assistantMessageEvent) =>
        process.stdout.write(
          JSON.stringify({ type: 'message_update', assistantMessageEvent }) + '\n',
        );
      // Ordered blocks like real Pi: thinking at 0, then text at 1.
      // A thinking delta must never surface as run.delta.
      emitUpdate({ type: 'thinking_start', contentIndex: 0 });
      emitUpdate({ type: 'thinking_delta', contentIndex: 0, delta: 'secret thought' });
      emitUpdate({ type: 'thinking_end', contentIndex: 0, content: 'secret thought' });
      const delta = JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: {
          type: 'text_delta',
          contentIndex: 1,
          delta: 'line-one\u2028line-two',
        },
      });
      emitUpdate({ type: 'text_start', contentIndex: 1 });
      // Split the record across two writes: LF-only framing must
      // reassemble it, and U+2028 must survive intact.
      process.stdout.write(delta.slice(0, 20));
      setTimeout(() => {
        process.stdout.write(delta.slice(20) + '\n');
        emitUpdate({ type: 'text_end', contentIndex: 1, content: 'line-one\u2028line-two' });
        respond(cmd, { disposition: 'started' });
        process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
      }, 10);
      break;
    }
    case 'abort':
      respond(cmd, {});
      process.stdout.write(JSON.stringify({ type: 'agent_settled' }) + '\n');
      break;
    case 'set_thinking_level':
      // Pi 1.12 RPC takes `level`; success only for a real level.
      thinkingLevel = cmd.level;
      respond(cmd, {}, typeof cmd.level === 'string');
      break;
    case 'get_commands':
      respond(cmd, {
        commands: [{ name: 'synthetic', description: 'fixture', source: 'extension' }],
      });
      break;
    case 'get_tree':
      respond(cmd, { tree: [{ id: 'e1', children: [] }], leafId: 'e1' });
      break;
    case 'get_session_stats':
      respond(cmd, { sessionId: 'synthetic-session-1', messageCount: 2 });
      break;
    case 'compact':
      respond(cmd, { summary: 'synthetic summary' });
      break;
    case 'set_session_name':
      respond(cmd, {});
      break;
    default:
      respond(cmd, {}, false);
  }
});
