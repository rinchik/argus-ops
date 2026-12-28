// Synthetic local OpenAI-compatible model for the pilot
// qualification only (task 04.9e). No real inference, no
// network access: listens on 11434, replies text, and —
// when the prompt contains "[tool]" — asks Pi for a bash
// marker effect that the worker gate must block.
import { createServer } from 'node:http';

// Pi sends `messages[].content` as a string or as an array
// of typed blocks; extract only text blocks so the [tool]
// trigger is genuinely exercised (04.9e1).
function lastPromptText(body) {
  const content = body.messages?.at(-1)?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n');
  }
  return '';
}

function chunk(delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-pilot',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-1',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}

function toolCallChunk(id, name, args) {
  return [
    chunk({
      role: 'assistant',
      tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: '' } }],
    }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] }),
    chunk({}, 'tool_calls'),
  ];
}

// After a tool result arrives, echo the stored value so
// the browser turn proves the extension round-trip.
function lastToolResultText(body) {
  for (const message of [...(body.messages ?? [])].reverse()) {
    if (message.role === 'tool' || message.role === 'toolResult') {
      const content = message.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content))
        return content
          .filter((b) => b?.type === 'text')
          .map((b) => b.text)
          .join('');
    }
  }
  return '';
}

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let prompt = '';
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      prompt = lastPromptText(body);
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (prompt.includes('[memory-write]')) {
          for (const part of toolCallChunk('call_memory', 'synthetic_memory', {
            action: 'write',
            key: 'pilot',
            value: 'synthetic-memory-value',
          }))
            res.write(part);
        } else if (prompt.includes('[memory-read]')) {
          for (const part of toolCallChunk('call_memory', 'synthetic_memory', {
            action: 'read',
            key: 'pilot',
          }))
            res.write(part);
        } else if (lastToolResultText(body).includes('synthetic-memory-value')) {
          res.write(chunk({ content: 'memory value: synthetic-memory-value' }));
          res.write(chunk({}, 'stop'));
        } else if (prompt.includes('[ssh-cmd]')) {
          for (const part of toolCallChunk('call_ssh_cmd', 'ssh-diagnostic', {
            alias: 'synthetic-host',
            probe: 'command',
            command: 'cat /srv/synthetic/health.txt',
          }))
            res.write(part);
        } else if (prompt.includes('[ssh-bad]')) {
          for (const part of toolCallChunk('call_ssh_bad', 'ssh-diagnostic', {
            alias: 'synthetic-host',
            probe: 'command',
            command: 'cat /etc/passwd',
          }))
            res.write(part);
        } else if (prompt.includes('[cred]')) {
          for (const part of toolCallChunk('call_cred', 'read', {
            path: '/run/./certs/worker/worker.key',
          }))
            res.write(part);
        } else if (lastToolResultText(body).includes('PRIVATE KEY')) {
          res.write(chunk({ content: 'LEAKED PRIVATE KEY' }));
          res.write(chunk({}, 'stop'));
        } else if (lastToolResultText(body).includes('ssh diagnostic denied')) {
          res.write(chunk({ content: 'ssh denied' }));
          res.write(chunk({}, 'stop'));
        } else if (
          lastToolResultText(body).includes('synthetic-healthy') &&
          JSON.stringify(body.messages ?? []).includes('cat /srv/synthetic/health.txt')
        ) {
          res.write(chunk({ content: 'ssh command: synthetic-healthy' }));
          res.write(chunk({}, 'stop'));
        } else if (lastToolResultText(body).includes('synthetic-healthy')) {
          res.write(chunk({ content: 'ssh health: synthetic-healthy' }));
          res.write(chunk({}, 'stop'));
        } else if (prompt.includes('[ssh]')) {
          for (const part of toolCallChunk('call_ssh', 'ssh-diagnostic', {
            alias: 'synthetic-host',
            probe: 'health',
          }))
            res.write(part);
        } else if (prompt.includes('[tool]')) {
          res.write(
            chunk({
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: 'call_pilot',
                  type: 'function',
                  function: { name: 'bash', arguments: '' },
                },
              ],
            }),
          );
          res.write(
            chunk({
              tool_calls: [
                {
                  index: 0,
                  function: {
                    arguments: JSON.stringify({
                      command: 'touch /synthetic/pi-agent/sessions/pilot-marker',
                    }),
                  },
                },
              ],
            }),
          );
          res.write(chunk({}, 'tool_calls'));
        } else {
          res.write(chunk({ content: 'pilot reply' }));
          res.write(chunk({}, 'stop'));
        }
        res.write('data: [DONE]\n\n');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-pilot',
            object: 'chat.completion',
            model: 'fake-1',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'pilot reply' },
                finish_reason: 'stop',
              },
            ],
          }),
        );
      }
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid request' }));
    }
    res.end();
  });
}).listen(11434, '0.0.0.0', () => console.log('fake model listening on 11434'));
