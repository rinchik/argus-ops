import { spawn, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PiClient } from '../src/pi/client.js';
import type { PiConfig } from '../src/config/index.js';
import { createLogger } from '../src/logging/logger.js';
import type { PiSessionEvent } from '../src/pi/protocol.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mock-pi.mjs', import.meta.url));

function mockConfig(workdir: string): PiConfig {
  return {
    provider: undefined,
    model: undefined,
    thinking: undefined,
    workdir,
    agentDir: workdir,
    tools: ['read'],
    extraSkillDirs: [],
    extraExtensionDirs: [],
    extraPromptDirs: [],
    extraPackageDirs: [],
    extensions: [],
    skills: [],
    promptTemplates: [],
    noExtensions: false,
    noSkills: false,
    noPromptTemplates: false,
    appendSystemPromptFile: undefined,
    timeoutMs: 5_000,
    allowedEndpoints: [],
    allowedModels: [],
    shutdownTimeoutMs: 2_000,
  };
}

function spawnMock(scenario: string) {
  return (args: string[], options: SpawnOptions): ReturnType<typeof spawn> =>
    spawn(process.execPath, [FIXTURE, ...args], {
      ...options,
      env: { ...options.env, MOCK_PI_SCENARIO: scenario },
    });
}

let workdir: string;
const clients: PiClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.stop().catch(() => undefined);
  }
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

function makeClient(
  scenario: string,
  opts: { autoRestart?: boolean; marker?: string } = {},
): PiClient {
  workdir = mkdtempSync(join(tmpdir(), 'argus-pi-'));
  const logger = createLogger({ level: 'fatal', service: 'test', sink: () => undefined });
  const client = new PiClient({
    config: mockConfig(workdir),
    logger,
    env: { MOCK_PI_SCENARIO: scenario, ...(opts.marker ? { MOCK_PI_MARKER: opts.marker } : {}) },
    autoRestart: opts.autoRestart ?? false,
    spawnFn: spawnMock(scenario),
  });
  clients.push(client);
  return client;
}

async function waitFor(predicate: () => boolean, maxMs = 8_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`waitFor: predicate not met within ${maxMs}ms`);
}

describe('PiClient with mock pi', () => {
  it('streams a complete prompt lifecycle', async () => {
    const client = makeClient('complete');
    await client.start();
    expect(client.isRunning()).toBe(true);

    const seen: PiSessionEvent[] = [];
    client.on('event', (event) => seen.push(event));

    const { disposition } = await client.prompt('hello mock');
    expect(disposition).toBe('started');

    const settled = await client.waitForSettled(8_000);
    expect(settled).toEqual({ aborted: false });

    await waitFor(() => seen.some((e) => e.type === 'agent_settled'));
    const types = seen.map((e) => e.type);
    expect(types).toContain('agent_start');
    expect(types).toContain('message_update');
    expect(types).toContain('message_end');
    expect(types).toContain('agent_end');
    expect(types).toContain('agent_settled');

    const textDeltas = seen.filter((e) => e.assistantMessageEvent?.type === 'text_delta');
    expect(textDeltas.length).toBeGreaterThan(1);
    const finalMessage = seen.find(
      (e) => e.type === 'message_end' && (e.message as { role?: string })?.role === 'assistant',
    );
    const content = (
      finalMessage?.message as unknown as { content: { type: string; text: string }[] }
    ).content;
    expect(content.map((block) => block.text).join('')).toBe('mock answer for: hello mock');
  });

  it('captures tool execution events', async () => {
    const client = makeClient('tools');
    await client.start();
    const seen: PiSessionEvent[] = [];
    client.on('event', (event) => seen.push(event));
    await client.prompt('run something');
    await client.waitForSettled(8_000);
    expect(seen.some((e) => e.type === 'tool_execution_start')).toBe(true);
    const end = seen.find((e) => e.type === 'tool_execution_end');
    expect(end?.toolName).toBe('bash');
    expect(end?.isError).toBe(false);
  });

  it('passes configured resource paths as structured argv and answers resource RPCs', async () => {
    const captured: string[][] = [];
    const capturing = (args: string[], options: SpawnOptions): ReturnType<typeof spawn> => {
      captured.push([...args]);
      return spawn(process.execPath, [FIXTURE, ...args], {
        ...options,
        env: { ...options.env, MOCK_PI_SCENARIO: 'complete' },
      });
    };
    workdir = mkdtempSync(join(tmpdir(), 'argus-pi-'));
    const config = {
      ...mockConfig(workdir),
      extraSkillDirs: ['/resources/skills'],
      extraExtensionDirs: ['/resources/extensions'],
      extraPromptDirs: ['/resources/prompts'],
      extraPackageDirs: ['/resources/pkg'],
      extensions: ['/resources/one.ts'],
      noSkills: true,
    };
    const client = new PiClient({
      config,
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      autoRestart: false,
      spawnFn: capturing,
    });
    clients.push(client);
    await client.start();
    const args = captured[0] ?? [];
    expect(args).toContain('--skill');
    expect(args).toContain('/resources/skills');
    expect(args).toContain('--extension');
    expect(args).toContain('/resources/pkg');
    expect(args).toContain('/resources/one.ts');
    expect(args).toContain('--prompt-template');
    expect(args).toContain('--no-skills');
    // --tools allowlist still present before resource flags
    expect(args.indexOf('--tools')).toBeLessThan(args.indexOf('--skill'));
    expect(await client.getCommands()).toEqual({ commands: [] });
    expect(await client.getAvailableModels()).toEqual({ models: [] });
  });

  it('passes the configured tool allowlist (incl. bash) as a single --tools argv', async () => {
    const captured: string[][] = [];
    const capturing = (args: string[], options: SpawnOptions): ReturnType<typeof spawn> => {
      captured.push([...args]);
      return spawn(process.execPath, [FIXTURE, ...args], {
        ...options,
        env: { ...options.env, MOCK_PI_SCENARIO: 'complete' },
      });
    };
    workdir = mkdtempSync(join(tmpdir(), 'argus-pi-'));
    const client = new PiClient({
      config: { ...mockConfig(workdir), tools: ['read', 'grep', 'find', 'ls', 'bash'] },
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      autoRestart: false,
      spawnFn: capturing,
    });
    clients.push(client);
    await client.start();
    const args = captured[0] ?? [];
    expect(args[args.indexOf('--tools') + 1]).toBe('read,grep,find,ls,bash');
  });

  it('resets context with new_session', async () => {
    const client = makeClient('complete');
    await client.start();
    const before = await client.getState();
    await client.prompt('first');
    await client.waitForSettled(8_000);
    const afterPrompt = await client.getState();
    expect(afterPrompt.sessionId).toBe(before.sessionId);

    const reset = await client.newSession();
    expect(reset.cancelled).toBe(false);
    const afterReset = await client.getState();
    expect(afterReset.sessionId).not.toBe(before.sessionId);
  });

  it('aborts a hanging run and reports aborted settlement', async () => {
    const client = makeClient('hang');
    await client.start();
    await client.prompt('long running');
    const settledPromise = client.waitForSettled(8_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await client.abort();
    const settled = await settledPromise;
    expect(settled).toEqual({ aborted: true });
  });

  it('invalidates a previous settlement when a new prompt starts', async () => {
    const client = makeClient('complete');
    await client.start();
    const settledEvents: { aborted: boolean }[] = [];
    client.on('settled', (info) => settledEvents.push(info));
    await client.prompt('first run');
    await client.waitForSettled(8_000);
    // Without the reset, this second waitForSettled would resolve immediately
    // against the previous run's settlement.
    await client.prompt('second run');
    const settled = await client.waitForSettled(8_000);
    expect(settled.aborted).toBe(false);
    expect(settledEvents).toHaveLength(2);
  });

  it('rejects a second prompt while the agent is streaming', async () => {
    const client = makeClient('hang');
    await client.start();
    await client.prompt('first');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(client.prompt('second')).rejects.toThrow(/prompt rejected/);
  });

  it('surfaces provider errors through events and settles', async () => {
    const client = makeClient('error');
    await client.start();
    const seen: PiSessionEvent[] = [];
    client.on('event', (event) => seen.push(event));
    await client.prompt('trigger error');
    const settled = await client.waitForSettled(8_000);
    expect(settled.aborted).toBe(false);
    const errorEvent = seen.find((e) => e.assistantMessageEvent?.type === 'error');
    expect(errorEvent?.assistantMessageEvent?.error).toBe('mock provider failure');
  });

  it('detects unexpected process exit and can auto-restart', async () => {
    const marker = join(tmpdir(), `argus-crash-marker-${Date.now()}`);
    const client = makeClient('crash-once', { autoRestart: true, marker });
    await client.start();
    const exits: { unexpected: boolean }[] = [];
    client.on('exit', (info) => exits.push(info));
    await client.prompt('crash now');
    // The settled waiter must reject when the process dies mid-run.
    await expect(client.waitForSettled(5_000)).rejects.toThrow(/exited/);
    // First auto-restart backoff is ~1s; give it time and verify recovery.
    await waitFor(() => client.isRunning(), 6_000);
    expect(exits.some((e) => e.unexpected)).toBe(true);
    expect(client.getRestartAttempts()).toBeGreaterThanOrEqual(1);
    // The restarted process no longer crashes; a fresh prompt completes.
    await client.prompt('after restart');
    const settled = await client.waitForSettled(8_000);
    expect(settled.aborted).toBe(false);
    rmSync(marker, { force: true });
  });

  it('stops gracefully without marking the exit unexpected', async () => {
    const client = makeClient('complete');
    await client.start();
    const exits: { unexpected: boolean; code: number | null }[] = [];
    client.on('exit', (info) => exits.push(info));
    await client.stop();
    expect(client.isRunning()).toBe(false);
    expect(exits).toHaveLength(1);
    expect(exits[0]?.unexpected).toBe(false);
  });

  it('rejects commands when the process is not running', async () => {
    const client = makeClient('complete');
    await expect(client.prompt('no process')).rejects.toThrow(/not running/);
  });
});
