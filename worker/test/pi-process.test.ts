import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';
import type { RunEvent } from '@argus/runner-protocol';

const FAKE_PI = fileURLToPath(new URL('./fixtures/fake-pi.mjs', import.meta.url));

let dir: string;
let proc: PiRpcProcess | undefined;

afterEach(() => {
  proc?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('PiRpcProcess (04.1)', () => {
  it('spawns with structured argv, frames LF only (U+2028 survives, split lines reassemble)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    proc.submitTurn({ runId: 'run-1', prompt: 'hello pi', epoch: 1 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.map((event) => event.type)).toEqual([
      'run.started',
      'run.thinking',
      'run.thinking',
      'run.thinking',
      'run.delta',
      'run.delta',
      'run.delta',
      'run.done',
    ]);
    expect(events.map((event) => event.cursor)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(events.every((event) => event.epoch === 1)).toBe(true);
    const delta = events[5];
    expect(delta?.type).toBe('run.delta');
    if (delta?.type === 'run.delta') {
      expect(delta.text).toContain('line-one');
      expect(delta.text).toContain('line-two');
      expect(delta.text).toContain('\u2028');
    }
  });

  it('rejects a requested session id with no file instead of starting a new session (09.1a4)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-missing-session-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    await expect(
      proc.submitTurn({
        runId: 'run-missing',
        sessionId: 'no-such-session',
        prompt: 'hello',
        epoch: 1,
      }),
    ).rejects.toThrow('requested session not found');
    expect(events.some((e) => e.type === 'run.error' && e.code === 'turn_rejected')).toBe(true);
    expect(events.some((e) => e.type === 'run.started')).toBe(false);
  });

  it('accepts the first turn on the verified active unsaved session, rejects other file-less ids', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-unsaved-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    // No file exists for the active session (fake Pi writes none);
    // the first turn on the active id must still be accepted.
    const outcome = await proc.submitTurn({
      runId: 'run-first',
      sessionId: 'synthetic-session-1',
      prompt: 'first turn',
      epoch: 1,
    });
    expect(outcome.sessionId).toBe('synthetic-session-1');
    expect(events.some((e) => e.type === 'run.started')).toBe(true);
    // Wait for the fake Pi's agent_settled before the next turn.
    const deadline = Date.now() + 2_000;
    while (!events.some((e) => e.type === 'run.done') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(events.some((e) => e.type === 'run.done')).toBe(true);
    // A different file-less id is not the active session: reject,
    // never apply the turn to the active session's context.
    await expect(
      proc.submitTurn({
        runId: 'run-foreign',
        sessionId: 'some-other-unsaved-id',
        prompt: 'hello',
        epoch: 1,
      }),
    ).rejects.toThrow('requested session not found');
    // Session commands on the active unsaved id work; on an
    // unknown id they reject instead of hitting the wrong session.
    await expect(
      proc.sessionCommand!('synthetic-session-1', { type: 'get_state' }),
    ).resolves.toMatchObject({ sessionId: 'synthetic-session-1' });
    await expect(
      proc.sessionCommand!('some-other-unsaved-id', { type: 'get_state' }),
    ).rejects.toThrow('requested session not found');
  });

  it('applies thinking level after the model using Pi RPC `level`', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-thinking-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    await proc.ensureReady(5_000);
    await proc.submitTurn({
      runId: 'run-thinking',
      sessionId: 'synthetic-session-1',
      prompt: 'first turn',
      provider: 'synthetic-local',
      modelId: 'local-1',
      thinkingLevel: 'high',
      epoch: 1,
    });
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      const state = (await proc.sessionCommand!('synthetic-session-1', { type: 'get_state' }).catch(
        () => null,
      )) as { thinkingLevel?: string } | null;
      if (state?.thinkingLevel === 'high') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await expect(
      proc.sessionCommand!('synthetic-session-1', { type: 'get_state' }),
    ).resolves.toMatchObject({ thinkingLevel: 'high' });
  });

  it('does not re-send set_model/set_thinking_level or switch_session when unchanged (R.25)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-dedup-'));
    const logFile = join(dir, 'commands.jsonl');
    process.env.FAKE_PI_LOG = logFile;
    try {
      proc = new PiRpcProcess({
        piExecutable: process.execPath,
        argsPrefix: [FAKE_PI],
        agentDir: join(dir, 'agent'),
        sessionDir: join(dir, 'sessions'),
        cwd: dir,
        homeDir: join(dir, 'home'),
      });
      await proc.ensureReady(5_000);
      const turn = (runId: string) =>
        proc!.submitTurn({
          runId,
          sessionId: 'synthetic-session-1',
          prompt: 'again',
          provider: 'synthetic-local',
          modelId: 'local-1',
          thinkingLevel: 'high',
          epoch: 1,
        });
      await turn('run-dedup-1');
      await new Promise((resolve) => setTimeout(resolve, 100));
      await turn('run-dedup-2');
      await new Promise((resolve) => setTimeout(resolve, 100));
      // Background state reads on the already-active session
      // must not switch away and back.
      await proc.sessionCommand!('synthetic-session-1', { type: 'get_state' });
      await proc.sessionCommand!('synthetic-session-1', { type: 'get_state' });
      const commands = readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { type: string });
      const count = (type: string) => commands.filter((c) => c.type === type).length;
      // The fixture already reports this model, so neither
      // turn may re-send set_model; the level is set once
      // (fixture starts at 'off') and never repeated.
      expect(count('set_model')).toBe(0);
      expect(count('set_thinking_level')).toBe(1);
      expect(count('switch_session')).toBe(0);
    } finally {
      delete process.env.FAKE_PI_LOG;
    }
  });

  it('forwards only the configured PIHOLE_* names into the Pi child env', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-pihole-env-'));
    const dumpFile = join(dir, 'env.json');
    process.env.FAKE_PI_ENV_DUMP = dumpFile;
    process.env.PIHOLE_BASE_URL = 'https://pihole.synthetic.test/';
    process.env.PIHOLE_APP_PASSWORD = 'synthetic-only';
    process.env.PIHOLE_INSECURE_TLS = '1';
    process.env.ARGUS_TEST_LEAK = 'must-not-forward';
    try {
      proc = new PiRpcProcess({
        piExecutable: process.execPath,
        argsPrefix: [FAKE_PI],
        agentDir: join(dir, 'agent'),
        sessionDir: join(dir, 'sessions'),
        cwd: dir,
        homeDir: join(dir, 'home'),
      });
      await proc.ensureReady(5_000);
      const dumped = JSON.parse(readFileSync(dumpFile, 'utf8')) as Record<string, unknown>;
      expect(dumped).toEqual({
        PIHOLE_BASE_URL: 'https://pihole.synthetic.test/',
        PIHOLE_APP_PASSWORD: 'synthetic-only',
        PIHOLE_INSECURE_TLS: '1',
        LEAKED: null,
      });
    } finally {
      delete process.env.FAKE_PI_ENV_DUMP;
      delete process.env.PIHOLE_BASE_URL;
      delete process.env.PIHOLE_APP_PASSWORD;
      delete process.env.PIHOLE_INSECURE_TLS;
      delete process.env.ARGUS_TEST_LEAK;
    }
  });

  it('does not reload after the first reply flushes the session file (first-save transition)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-first-save-'));
    const logFile = join(dir, 'commands.jsonl');
    process.env.FAKE_PI_LOG = logFile;
    process.env.FAKE_PI_SESSION_DIR = join(dir, 'sessions');
    try {
      proc = new PiRpcProcess({
        piExecutable: process.execPath,
        argsPrefix: [FAKE_PI],
        agentDir: join(dir, 'agent'),
        sessionDir: join(dir, 'sessions'),
        cwd: dir,
        homeDir: join(dir, 'home'),
      });
      const events: RunEvent[] = [];
      proc.onEvent((event) => events.push(event));
      await proc.ensureReady(5_000);
      const turn = (runId: string) =>
        proc!.submitTurn({
          runId,
          sessionId: 'synthetic-session-1',
          prompt: 'again',
          provider: 'synthetic-local',
          modelId: 'local-1',
          thinkingLevel: 'high',
          epoch: 1,
        });
      await turn('run-first-save-1');
      const deadline = Date.now() + 2_000;
      while (events.filter((e) => e.type === 'run.done').length < 1 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(existsSync(join(dir, 'sessions', 'synthetic-session-1.jsonl'))).toBe(true);
      await turn('run-first-save-2');
      const commands = readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { type: string });
      const count = (type: string) => commands.filter((c) => c.type === type).length;
      expect(count('switch_session')).toBe(0);
      expect(count('set_model')).toBe(0);
      expect(count('set_thinking_level')).toBe(1);
    } finally {
      delete process.env.FAKE_PI_LOG;
      delete process.env.FAKE_PI_SESSION_DIR;
    }
  });

  it('newSession returns the verified active id for the first turn', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-new-session-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    await proc.ensureReady(5_000);
    const created = await proc.newSession();
    expect(created.sessionId).toBe('synthetic-session-1');
    const outcome = await proc.submitTurn({
      runId: 'run-after-create',
      sessionId: created.sessionId,
      prompt: 'hello after create',
      epoch: 1,
    });
    expect(outcome.sessionId).toBe('synthetic-session-1');
  });

  it('abort settles the run', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    proc.submitTurn({ runId: 'run-2', prompt: 'abort me', epoch: 0 });
    proc.abort('run-2');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.at(-1)?.type).toBe('run.done');
  });

  it('observes tool events without async-abort gating (blocking gate is 04.9b1)', async () => {
    // The fake-pi shim does not load the real Pi extension; the
    // blocking decision is proven against real Pi in real-pi.test.ts.
    // Here only observation is asserted: tool events are surfaced,
    // and no abort is synthesised from tool_execution_start.
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-'));
    const { ToolGate } = await import('../src/pi-extension/gate.js');
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
      toolGate: new ToolGate({ consume: () => false }),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    proc.submitTurn({ runId: 'run-read', prompt: 'please [read]', epoch: 0 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(
      events.some((e) => e.type === 'run.tool' && e.status === 'started' && e.name === 'read'),
    ).toBe(true);
    expect(events.some((e) => e.type === 'run.error')).toBe(false);
    expect(proc.sessionIdFor('run-read')).toBe('synthetic-session-1');
  });
});

describe('PiRpcProcess sessionCommand', () => {
  it('maps named commands onto Pi RPC and rejects unknown ones', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-cmd-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    await proc.ensureReady(5_000);
    const state = (await proc.sessionCommand!('synthetic-session-1', { type: 'get_state' })) as {
      sessionId?: string;
    };
    expect(state.sessionId).toBe('synthetic-session-1');
    expect(
      await proc.sessionCommand!('synthetic-session-1', {
        type: 'set_thinking_level',
        level: 'high',
      }),
    ).toEqual({
      ok: true,
      level: 'high',
    });
    expect(await proc.sessionCommand!('synthetic-session-1', { type: 'compact' })).toEqual({
      summary: 'synthetic summary',
    });
    const tools = (await proc.sessionCommand!('synthetic-session-1', { type: 'get_tools' })) as {
      tools: { name: string }[];
    };
    expect(tools.tools.map((t) => t.name)).toContain('read');
    // set_enabled_models persists atomically, preserving
    // unknown settings fields (P.2c).
    mkdirSync(join(dir, 'agent'), { recursive: true });
    writeFileSync(
      join(dir, 'agent', 'settings.json'),
      JSON.stringify({ defaultProvider: 'ollama', customField: 'keep-me' }),
    );
    const enabled = (await proc.sessionCommand!('synthetic-session-1', {
      type: 'set_enabled_models',
      patterns: ['ollama/*'],
    })) as { patterns: string[] };
    expect(enabled.patterns).toEqual(['ollama/*']);
    const saved = JSON.parse(readFileSync(join(dir, 'agent', 'settings.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(saved['defaultProvider']).toBe('ollama');
    expect(saved['customField']).toBe('keep-me');
    const cleared = (await proc.sessionCommand!('synthetic-session-1', {
      type: 'set_enabled_models',
      patterns: [],
    })) as { patterns: unknown };
    expect(cleared.patterns).toEqual([]);
    expect(
      JSON.parse(readFileSync(join(dir, 'agent', 'settings.json'), 'utf8')) as Record<
        string,
        unknown
      >,
    ).not.toHaveProperty('enabledModels');
    await expect(proc.sessionCommand!('synthetic-session-1', { type: 'bogus' })).rejects.toThrow(
      /unknown session command/,
    );
    await expect(
      proc.sessionCommand!('synthetic-session-1', { type: 'extension_ui_input' }),
    ).rejects.toThrow(/not supported/);
  });
});

describe('PiRpcProcess single turn and deltas (04.9b3)', () => {
  it('rejects a second turn while one is active and streams thinking separately', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-pi-rpc-'));
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    const events: RunEvent[] = [];
    proc.onEvent((event) => events.push(event));
    await proc.ensureReady(5_000);
    const first = proc.submitTurn({ runId: 'run-a', prompt: 'hello', epoch: 1 });
    await expect(proc.submitTurn({ runId: 'run-b', prompt: 'overlap', epoch: 1 })).rejects.toThrow(
      /already active/,
    );
    await first;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const deltas = events.filter(
      (e): e is Extract<RunEvent, { type: 'run.delta' }> =>
        e.type === 'run.delta' && e.phase === 'delta',
    );
    expect(deltas.every((e) => !e.text?.includes('secret thought'))).toBe(true);
    expect(deltas.some((e) => e.text?.includes('line-one'))).toBe(true);
    // Thinking streams live as run.thinking, never as task output.
    expect(
      events.some(
        (e): e is Extract<RunEvent, { type: 'run.thinking' }> =>
          e.type === 'run.thinking' && Boolean(e.text?.includes('secret thought')),
      ),
    ).toBe(true);
    expect(events.at(-1)?.type).toBe('run.done');
  });
});
