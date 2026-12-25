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
    proc.start('run-1');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.map((event) => event.type)).toEqual(['run.started', 'run.delta', 'run.done']);
    expect(events.map((event) => event.cursor)).toEqual([1, 2, 3]);
    const delta = events[1];
    expect(delta?.type).toBe('run.delta');
    if (delta?.type === 'run.delta') {
      expect(delta.text).toContain('line-one');
      expect(delta.text).toContain('line-two');
      expect(delta.text).toContain('\u2028');
    }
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
    proc.start('run-2');
    proc.abort('run-2');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.at(-1)?.type).toBe('run.done');
  });
});
