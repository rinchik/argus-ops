import { mkdtempSync, rmSync } from 'node:fs';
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
      'run.delta',
      'run.thinking',
      'run.done',
    ]);
    expect(events.map((event) => event.cursor)).toEqual([1, 2, 3, 4]);
    expect(events.every((event) => event.epoch === 1)).toBe(true);
    const delta = events[1];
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
    const deltas = events.filter((e) => e.type === 'run.delta');
    expect(deltas.every((e) => e.type !== 'run.delta' || !e.text.includes('secret thought'))).toBe(
      true,
    );
    // Thinking streams live as run.thinking, never as task output.
    expect(events.some((e) => e.type === 'run.thinking' && e.text.includes('secret thought'))).toBe(
      true,
    );
    expect(events.at(-1)?.type).toBe('run.done');
  });
});
