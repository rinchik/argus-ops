import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';
import { RunnerSupervisor } from '../src/supervisor.js';

const FAKE_PI = fileURLToPath(new URL('./fixtures/fake-pi.mjs', import.meta.url));

let dir: string;
let supervisor: RunnerSupervisor | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('RunnerSupervisor (04.7)', () => {
  it('starts, reports running, and closes only after confirmed exit', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-supervisor-'));
    const pi = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    supervisor = new RunnerSupervisor(pi);
    await supervisor.start();
    expect(supervisor.currentState).toBe('running');
    await supervisor.stop(2_000);
    expect(supervisor.currentState).toBe('closed');
  });

  it('marks a crashed runner uncertain and never replays it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-supervisor-'));
    const pi = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir: join(dir, 'sessions'),
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    supervisor = new RunnerSupervisor(pi);
    await supervisor.start();
    supervisor.markCrashed();
    expect(supervisor.currentState).toBe('uncertain');
    await supervisor.stop(2_000);
    expect(supervisor.currentState).toBe('closed');
  });
});
