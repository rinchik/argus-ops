import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';

const PI_AVAILABLE = (() => {
  try {
    execFileSync('which', ['pi'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

let dir: string;
let proc: PiRpcProcess | undefined;
let modelServer: Server | undefined;

afterEach(async () => {
  proc?.stop();
  if (modelServer) await new Promise<void>((resolve) => modelServer?.close(() => resolve()));
  modelServer = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function chunk(delta: unknown, finishReason: string | null = null, usage?: unknown): string {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-synthetic',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-1',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  })}\n\n`;
}

function textOf(body: { messages?: { content?: unknown }[] }): string {
  return (body.messages ?? [])
    .map((m) => {
      if (typeof m.content === 'string') return m.content;
      if (Array.isArray(m.content))
        return m.content
          .filter((b) => b && typeof b === 'object' && (b as { type?: string }).type === 'text')
          .map((b) => String((b as { text?: unknown }).text ?? ''))
          .join('\n');
      return '';
    })
    .join('\n');
}

/**
 * Fake model for compaction: reports a large usage on every
 * assistant reply so Pi's threshold check fires, answers
 * summarization prompts with a summary that preserves the
 * early fact, and answers recall prompts only from what is
 * actually in the request (summary or surviving history).
 */
async function startFakeModel(opts: { slowSummaryMs?: number; usageTotal?: number } = {}) {
  const stats = {
    summaryCalls: 0,
    normalCalls: 0,
    promptChars: [] as number[],
    lastNormalText: '',
  };
  modelServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        stream?: boolean;
        messages?: { content?: unknown }[];
      };
      const text = textOf(body);
      const isSummary =
        /conversation to summarize|NEW conversation messages|earlier context from an ongoing conversation/i.test(
          text,
        );
      const usageTotal = opts.usageTotal ?? 6010;
      const usage = {
        prompt_tokens: usageTotal - 10,
        completion_tokens: 10,
        total_tokens: usageTotal,
        prompt_tokens_details: { cached_tokens: 0 },
      };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (isSummary) {
          stats.summaryCalls += 1;
          if (opts.slowSummaryMs) await new Promise((r) => setTimeout(r, opts.slowSummaryMs));
          const fact = text.includes('SYNTH-FACT-42') ? ' Codename: SYNTH-FACT-42.' : '';
          res.write(chunk({ content: `Summary of earlier conversation.${fact}` }));
          res.write(chunk({}, 'stop', usage));
        } else {
          stats.normalCalls += 1;
          stats.promptChars.push(text.length);
          stats.lastNormalText = text;
          // Any user message (continuations after compaction end
          // with an assistant message, not the original prompt).
          if (/recall codename/i.test(text)) {
            res.write(
              chunk({ content: text.includes('SYNTH-FACT-42') ? 'SYNTH-FACT-42' : 'UNKNOWN' }),
            );
          } else if (/first note/i.test(text)) {
            res.write(chunk({ content: `Noted: SYNTH-FACT-42 ${'y'.repeat(1200)}` }));
          } else {
            res.write(chunk({ content: `filler ${'x'.repeat(1200)}` }));
          }
          res.write(chunk({}, 'stop', usage));
        }
        res.write('data: [DONE]\n\n');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-synthetic',
            object: 'chat.completion',
            model: 'fake-1',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'synthetic reply' },
                finish_reason: 'stop',
              },
            ],
          }),
        );
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => {
    if (!modelServer) return resolve();
    modelServer.listen(0, '127.0.0.1', resolve);
  });
  return { port: (modelServer!.address() as { port: number }).port, stats };
}

async function makeProcess(
  port: number,
  opts: { compactionEnabled?: boolean } = {},
): Promise<string[]> {
  dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-compact-'));
  const agentDir = join(dir, 'agent');
  const sessionDir = join(dir, 'sessions');
  const cwd = join(dir, 'work');
  for (const d of [agentDir, sessionDir, cwd, join(dir, 'home')]) mkdirSync(d, { recursive: true });
  // Test-only reduced budget: 8192 window, threshold 512 tokens,
  // keep 200 recent. Applied directly to the synthetic settings
  // (the deployed path derives the same shape from the catalog).
  writeFileSync(
    join(agentDir, 'settings.json'),
    JSON.stringify({
      defaultProvider: 'fake-local',
      defaultModel: 'fake-1',
      compaction: {
        enabled: opts.compactionEnabled ?? true,
        modelOverrides: { 'fake-local/fake-1': { reserveTokens: 7680, keepRecentTokens: 200 } },
      },
    }),
  );
  writeFileSync(
    join(agentDir, 'models.json'),
    JSON.stringify({
      providers: {
        'fake-local': {
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: 'openai-completions',
          apiKey: 'synthetic-test-key',
          models: [
            {
              id: 'fake-1',
              contextWindow: 8192,
              maxTokens: 4096,
              input: ['text'],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            },
          ],
        },
      },
    }),
  );
  proc = new PiRpcProcess({
    piExecutable: 'pi',
    agentDir,
    sessionDir,
    cwd,
    homeDir: join(dir, 'home'),
    trustProject: true,
  });
  const events: string[] = [];
  proc.onEvent((event) => events.push((event as unknown as { type: string }).type));
  await proc.ensureReady(15_000);
  return events;
}

function sessionFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.jsonl')) out.push(p);
    }
  };
  walk(root);
  return out;
}

function compactionCount(): number {
  let count = 0;
  for (const file of sessionFiles(join(dir, 'sessions'))) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      try {
        if ((JSON.parse(line) as { type?: string }).type === 'compaction') count += 1;
      } catch {
        /* malformed */
      }
    }
  }
  return count;
}

async function waitFor(events: string[], type: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!events.includes(type) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!events.includes(type)) throw new Error(`no ${type} in ${JSON.stringify(events)}`);
}

async function turn(runId: string, prompt: string, events: string[]): Promise<void> {
  // Like the real dispatch path: first turn starts the session,
  // later turns resume the same session id.
  const sessionId = proc!.getActiveSessionId() ?? undefined;
  proc!.submitTurn({ runId, prompt, epoch: 1, ...(sessionId ? { sessionId } : {}) });
  await waitFor(events, 'run.done', 30_000);
  events.length = 0;
}

async function waitForCompaction(count: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (compactionCount() < count && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  expect(compactionCount()).toBeGreaterThanOrEqual(count);
}

describe.skipIf(!PI_AVAILABLE)('real Pi automatic compaction (R.26)', () => {
  it('compacts twice automatically, shrinks provider input, and recalls the early fact', async () => {
    const { port, stats } = await startFakeModel();
    const events = await makeProcess(port);
    await turn('run-1', 'first note: remember the codename', events);
    await turn('run-2', 'add filler note one', events);
    // Compaction runs around the next prompt; poll for the entry.
    await waitForCompaction(1);
    await turn('run-3', 'recall codename', events);
    await turn('run-4', 'add filler note two', events);
    await waitForCompaction(2);
    expect(stats.summaryCalls).toBeGreaterThanOrEqual(2);
    // Post-compaction requests carry the summary instead of the
    // full history (the system prompt dominates raw char counts,
    // so assert on the summary's presence in the live request).
    expect(stats.promptChars.length).toBeGreaterThanOrEqual(4);
    // Recall after the second compaction: the fact survives only
    // inside a summary now, so a hit proves summary recall.
    const deltas: string[] = [];
    proc!.onEvent((event) => {
      if ((event as unknown as { type: string }).type === 'run.delta') {
        deltas.push(String((event as unknown as { text?: string }).text ?? ''));
      }
    });
    await turn('run-5', 'recall codename', events);
    expect(deltas.join('')).toContain('SYNTH-FACT-42');
    // The recall request itself carried the summary, not the
    // original history — the fact was recalled from it.
    expect(stats.lastNormalText).toContain('Summary of earlier conversation');
    // Measured drop: the first turn's 1200-char assistant block
    // is gone from the provider request after compaction, not
    // merely shadowed by a summary marker.
    expect(stats.lastNormalText).not.toContain('y'.repeat(200));
  }, 120_000);

  it('uncompacted control keeps the early assistant block in the request', async () => {
    const { port, stats } = await startFakeModel();
    const events = await makeProcess(port, { compactionEnabled: false });
    await turn('run-1', 'first note: remember the codename', events);
    await turn('run-2', 'add filler note one', events);
    await turn('run-3', 'recall codename', events);
    expect(compactionCount()).toBe(0);
    // Without compaction the first assistant block is still
    // sent verbatim — the contrast that proves the drop above
    // is caused by compaction, not by Pi trimming.
    expect(stats.lastNormalText).toContain('y'.repeat(200));
  }, 120_000);

  it('Stop during a slow manual compact settles and the next send works', async () => {
    const { port } = await startFakeModel({ slowSummaryMs: 4000, usageTotal: 100 });
    const events = await makeProcess(port);
    await turn('run-1', 'first note: remember the codename', events);
    const sessionId = proc!.getActiveSessionId()!;
    const compactPromise = proc!.sessionCommand!(sessionId, { type: 'compact' }).then(
      () => 'resolved' as const,
      () => 'rejected' as const,
    );
    // Wait until Pi actually reports compacting, then stop it.
    const compactDeadline = Date.now() + 10_000;
    let compacting = false;
    while (!compacting && Date.now() < compactDeadline) {
      const state = (await proc!.sessionCommand!(sessionId, { type: 'get_state' }).catch(
        () => null,
      )) as { isCompacting?: boolean } | null;
      compacting = state?.isCompacting === true;
      if (!compacting) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(compacting).toBe(true);
    const aborted = (await proc!.sessionCommand!(sessionId, { type: 'abort_compaction' })) as {
      aborted?: boolean;
    };
    expect(aborted.aborted).toBe(true);
    await Promise.race([compactPromise, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    // Session stays usable after cancellation.
    await turn('run-2', 'add filler note after abort', events);
  }, 60_000);
});
