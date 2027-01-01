import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearTitleMetadataCache,
  generateSessionTitle,
} from '../src/title-generation.js';
import { clearTitleObservations } from '../src/title-selection.js';

let dir: string;
let server: Server | undefined;
let calls: string[] = [];
let titleResponses: Record<string, { status: number; content?: string }> = {};

function listen(s: Server): Promise<number> {
  return new Promise((resolve) => {
    s.listen(0, '127.0.0.1', () => {
      resolve((s.address() as { port: number }).port);
    });
  });
}

function makeFixture() {
  dir = mkdtempSync(join(tmpdir(), 'argus-title-auto-'));
  const agentDir = join(dir, 'agent');
  const sessions = join(dir, 'sessions');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(sessions, { recursive: true });
  writeFileSync(
    join(agentDir, 'models.json'),
    JSON.stringify({
      providers: {
        ollama: {
          api: 'openai-completions',
          baseUrl: 'http://127.0.0.1:11434/v1',
          models: [
            { id: 'big-30b', name: 'Big', reasoning: true, input: ['text'] },
            { id: 'small-2b', name: 'Small', reasoning: false, input: ['text'] },
          ],
        },
      },
    }),
  );
  writeFileSync(
    join(sessions, 's1.jsonl'),
    [
      JSON.stringify({ type: 'session', id: 's1', version: 3, cwd: dir }),
      JSON.stringify({
        type: 'message',
        id: 'm1',
        message: { role: 'user', content: [{ type: 'text', text: 'Fix the Pi-hole DNS issue' }] },
      }),
      JSON.stringify({
        type: 'message',
        id: 'm2',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Checking now' }] },
      }),
    ].join('\n'),
  );
  return { agentDir, sessions };
}

async function startProxy() {
  calls = [];
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '', 'http://proxy');
    calls.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'big-30b', size: 25_000_000_000, details: { parameter_size: '30B' } },
            { name: 'small-2b', size: 1_674_000_000, details: { parameter_size: '2.7B' } },
          ],
        }),
      );
      return;
    }
    if (url.pathname === '/api/ps') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
      return;
    }
    if (url.pathname === '/v1/chat/completions') {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        const model = (JSON.parse(body) as { model?: string }).model ?? '';
        const spec = titleResponses[model] ?? { status: 200, content: 'Pi-hole DNS fix' };
        res.writeHead(spec.status, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: spec.content ? [{ message: { content: spec.content } }] : [],
          }),
        );
      });
      return;
    }
    res.writeHead(404).end();
  });
  const port = await listen(server);
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  server = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  clearTitleMetadataCache();
  clearTitleObservations();
});

describe('automatic title generation', () => {
  it('selects the smallest installed model without a model argument', async () => {
    const { agentDir, sessions } = makeFixture();
    const proxy = await startProxy();
    const generated = await generateSessionTitle({
      agentDir,
      sessionDir: sessions,
      sessionId: 's1',
      allowedEndpoints: ['http://host.docker.internal:11434/v1'],
      proxyUrl: proxy,
    });
    expect(generated).toEqual({ title: 'Pi-hole DNS fix', model: 'small-2b', provider: 'ollama' });
    expect(calls).toContain('GET /api/tags');
    expect(calls.filter((c) => c === 'POST /v1/chat/completions')).toHaveLength(1);
  });

  it('honours an explicit catalog model and rejects unknown ones', async () => {
    const { agentDir, sessions } = makeFixture();
    const proxy = await startProxy();
    const generated = await generateSessionTitle({
      agentDir,
      sessionDir: sessions,
      sessionId: 's1',
      model: 'big-30b',
      allowedEndpoints: ['http://host.docker.internal:11434/v1'],
      proxyUrl: proxy,
    });
    expect(generated.model).toBe('big-30b');
    await expect(
      generateSessionTitle({
        agentDir,
        sessionDir: sessions,
        sessionId: 's1',
        model: 'cloud-model',
        allowedEndpoints: ['http://host.docker.internal:11434/v1'],
        proxyUrl: proxy,
      }),
    ).rejects.toThrow(/not in the local profile catalog/);
  });

  it('tries at most one alternative after an invalid first title', async () => {
    const { agentDir, sessions } = makeFixture();
    const proxy = await startProxy();
    titleResponses = { 'small-2b': { status: 200, content: '   ' } };
    const generated = await generateSessionTitle({
      agentDir,
      sessionDir: sessions,
      sessionId: 's1',
      allowedEndpoints: ['http://host.docker.internal:11434/v1'],
      proxyUrl: proxy,
    });
    expect(generated.model).toBe('big-30b');
    expect(calls.filter((c) => c === 'POST /v1/chat/completions')).toHaveLength(2);
  });
});
