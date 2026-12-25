import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionRegistry } from '../src/session-registry.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('SessionRegistry (04.2)', () => {
  it('resumes by header id and forks with a fresh id', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    const registry = new SessionRegistry(dir);
    const created = registry.create();
    expect(registry.resume(created.id).id).toBe(created.id);
    const forked = registry.fork(created.id);
    expect(forked.id).not.toBe(created.id);
    expect(registry.list()).toHaveLength(2);
  });

  it('rejects same-session overlap and releases on idle exit', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    const registry = new SessionRegistry(dir);
    const session = registry.create();
    registry.acquire(session.id, 'worker-a');
    expect(() => registry.acquire(session.id, 'worker-b')).toThrow(/already locked/);
    registry.release(session.id, 'worker-a');
    registry.acquire(session.id, 'worker-b');
    expect(registry.list()[0]?.lockedBy).toBe('worker-b');
  });
});
