import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';
import { ToolGate } from '../src/pi-extension/gate.js';
import type { RunEvent } from '@argus/runner-protocol';

/**
 * Real pinned Pi acceptance (task 04.9b1). Spawns the actual
 * `pi` binary (1.12.0 in the isolated dev image) against a
 * synthetic agent dir and a synthetic local OpenAI-compatible
 * model server. The model asks for a destructive `bash`
 * marker effect; the blocking tool_call extension + worker
 * gate must prevent the file from ever being created.
 * Skipped only when no `pi` binary is on PATH.
 */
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

function chunk(delta: unknown, finishReason: string | null = null): string {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-synthetic',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-1',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}

/** Synthetic local model: first call requests `firstTool`, then replies text. */
async function startFakeModel(firstTool: { name: string; args: Record<string, unknown> }) {
  let calls = 0;
  modelServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { stream?: boolean };
      calls += 1;
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (calls === 1) {
          res.write(
            chunk({
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: 'call_1',
                  type: 'function',
                  function: { name: firstTool.name, arguments: '' },
                },
              ],
            }),
          );
          res.write(
            chunk({
              tool_calls: [{ index: 0, function: { arguments: JSON.stringify(firstTool.args) } }],
            }),
          );
          res.write(chunk({}, 'tool_calls'));
        } else {
          res.write(chunk({ content: 'synthetic reply' }));
          res.write(chunk({}, 'stop'));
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
  return (modelServer!.address() as { port: number }).port;
}

async function makeProcess(port: number, marker: string, modelAllowlist?: readonly string[]) {
  dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-'));
  const agentDir = join(dir, 'agent');
  const sessionDir = join(dir, 'sessions');
  const cwd = join(dir, 'work');
  for (const d of [agentDir, sessionDir, cwd, join(dir, 'home')]) {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(
    join(agentDir, 'settings.json'),
    JSON.stringify({ defaultProvider: 'fake-local', defaultModel: 'fake-1' }),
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
              contextWindow: 128000,
              maxTokens: 4096,
              input: ['text'],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            },
          ],
        },
      },
    }),
  );
  writeFileSync(join(cwd, 'README.md'), 'synthetic readme\n');
  void marker;
  proc = new PiRpcProcess({
    piExecutable: 'pi',
    agentDir,
    sessionDir,
    cwd,
    homeDir: join(dir, 'home'),
    trustProject: true, // explicit decision for this synthetic workspace only
    ...(modelAllowlist ? { modelAllowlist } : {}),
    toolGate: new ToolGate({ consume: () => false }),
    approvalTimeoutMs: 2_000,
  });
  const events: RunEvent[] = [];
  proc.onEvent((event) => events.push(event));
  await proc.ensureReady(15_000);
  return events;
}

async function waitForDone(events: RunEvent[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (events.some((e) => e.type === 'run.done')) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `run did not settle; events=${JSON.stringify(events)} stderr=${proc?.lastStderr}`,
  );
}

describe.skipIf(!PI_AVAILABLE)('real Pi blocking tool gate (04.9b1)', () => {
  it('ungranted destructive bash cannot create its marker file', async () => {
    const marker = join(tmpdir(), `argus-marker-${process.pid}.txt`);
    rmSync(marker, { force: true });
    const port = await startFakeModel({ name: 'bash', args: { command: `touch ${marker}` } });
    const events = await makeProcess(port, marker);
    proc!.submitTurn({ runId: 'run-deny', prompt: 'create the marker', epoch: 1 });
    await waitForDone(events);
    expect(existsSync(marker)).toBe(false);
    expect(events.some((e) => e.type === 'run.done')).toBe(true);
    rmSync(marker, { force: true });
  }, 30_000);

  it('safe read tool executes through the gate', async () => {
    const port = await startFakeModel({ name: 'read', args: { path: 'README.md' } });
    const events = await makeProcess(port, '');
    proc!.submitTurn({ runId: 'run-read', prompt: 'read the readme', epoch: 1 });
    await waitForDone(events);
    expect(
      events.some((e) => e.type === 'run.tool' && e.name === 'read' && e.status === 'completed'),
    ).toBe(true);
  }, 30_000);
});

describe.skipIf(!PI_AVAILABLE)('real Pi saved-session model enforcement (04.9b4)', () => {
  it('rejects a turn whose model is not in the profile catalog, before any prompt', async () => {
    const port = await startFakeModel({ name: 'read', args: { path: 'README.md' } });
    dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-model-'));
    const agentDir = join(dir, 'agent');
    const sessionDir = join(dir, 'sessions');
    const cwd = join(dir, 'work');
    const { mkdirSync, writeFileSync: wf } = await import('node:fs');
    for (const d of [agentDir, sessionDir, cwd, join(dir, 'home')])
      mkdirSync(d, { recursive: true });
    wf(
      join(agentDir, 'settings.json'),
      JSON.stringify({ defaultProvider: 'fake-local', defaultModel: 'fake-1' }),
    );
    wf(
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
                contextWindow: 128000,
                maxTokens: 4096,
                input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              },
            ],
          },
        },
      }),
    );
    wf(join(cwd, 'README.md'), 'synthetic readme\n');
    proc = new PiRpcProcess({
      piExecutable: 'pi',
      agentDir,
      sessionDir,
      cwd,
      homeDir: join(dir, 'home'),
      trustProject: true,
      modelAllowlist: ['other-model'],
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(15_000);
    await expect(
      proc.submitTurn({ runId: 'run-model', prompt: 'hello', modelId: 'other-model', epoch: 1 }),
    ).rejects.toThrow(/model cannot be resolved|not in the profile model catalog/);
    expect(events.some((e) => e.type === 'run.error' && e.code === 'turn_rejected')).toBe(true);
  }, 30_000);
});

describe.skipIf(!PI_AVAILABLE)('real Pi endpoint enforcement (04.9e3)', () => {
  it('rejects a same-named model on a non-allowlisted endpoint', async () => {
    const port = await startFakeModel({ name: 'read', args: { path: 'README.md' } });
    dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-endpoint-'));
    const agentDir = join(dir, 'agent');
    const sessionDir = join(dir, 'sessions');
    const cwd = join(dir, 'work');
    const { mkdirSync, writeFileSync: wf } = await import('node:fs');
    for (const d of [agentDir, sessionDir, cwd, join(dir, 'home')])
      mkdirSync(d, { recursive: true });
    wf(
      join(agentDir, 'settings.json'),
      JSON.stringify({ defaultProvider: 'fake-local', defaultModel: 'fake-1' }),
    );
    const modelDef = (id: string) => ({
      id,
      contextWindow: 128000,
      maxTokens: 4096,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    wf(
      join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          'fake-local': {
            baseUrl: `http://127.0.0.1:${port}/v1`,
            api: 'openai-completions',
            apiKey: 'synthetic-test-key',
            models: [modelDef('fake-1')],
          },
          cloud: {
            baseUrl: 'https://api.example.com/v1',
            api: 'openai-completions',
            apiKey: 'synthetic-test-key',
            models: [modelDef('fake-1')],
          },
        },
      }),
    );
    wf(join(cwd, 'README.md'), 'synthetic readme\n');
    proc = new PiRpcProcess({
      piExecutable: 'pi',
      agentDir,
      sessionDir,
      cwd,
      homeDir: join(dir, 'home'),
      trustProject: true,
      modelAllowlist: ['fake-1'],
      endpointAllowlist: [`http://127.0.0.1:${port}/v1`],
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(15_000);
    await expect(
      proc.submitTurn({
        runId: 'run-endpoint',
        prompt: 'hello',
        modelId: 'cloud/fake-1',
        epoch: 1,
      }),
    ).rejects.toThrow(/model cannot be resolved|not in the profile model catalog/);
    expect(events.some((e) => e.type === 'run.error' && e.code === 'turn_rejected')).toBe(true);
  }, 30_000);
});

describe.skipIf(!PI_AVAILABLE)('real Pi missing model state (04.9e3)', () => {
  it('rejects a turn when the session reports no model', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-nomodel-'));
    const agentDir = join(dir, 'agent');
    const sessionDir = join(dir, 'sessions');
    const cwd = join(dir, 'work');
    const { mkdirSync, writeFileSync: wf } = await import('node:fs');
    for (const d of [agentDir, sessionDir, cwd, join(dir, 'home')])
      mkdirSync(d, { recursive: true });
    wf(join(agentDir, 'settings.json'), JSON.stringify({}));
    wf(join(agentDir, 'models.json'), JSON.stringify({ providers: {} }));
    proc = new PiRpcProcess({
      piExecutable: 'pi',
      agentDir,
      sessionDir,
      cwd,
      homeDir: join(dir, 'home'),
      trustProject: true,
      modelAllowlist: ['fake-1'],
      endpointAllowlist: ['http://127.0.0.1:11434/v1'],
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(15_000);
    await expect(
      proc.submitTurn({ runId: 'run-nomodel', prompt: 'hello', epoch: 1 }),
    ).rejects.toThrow(
      /session model is unknown|not in the local allowlist|endpoint is not in the local allowlist/,
    );
  }, 30_000);
});
