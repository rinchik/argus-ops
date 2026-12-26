// Synthetic local OpenAI-compatible model for the pilot
// qualification only (task 04.9e). No real inference, no
// network access: listens on 11434, replies text, and —
// when the prompt contains "[tool]" — asks Pi for a bash
// marker effect that the worker gate must block.
import { createServer } from 'node:http';

function chunk(delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-pilot',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-1',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let prompt = '';
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      prompt = String(body.messages?.at(-1)?.content ?? '');
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (prompt.includes('[tool]')) {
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
