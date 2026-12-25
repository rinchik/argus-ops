import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileFence } from '../src/sessions/fence.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('FileFence (04.8a)', () => {
  it('acquires once; a racing second acquire fails', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-fence-'));
    const fence = new FileFence(dir);
    expect(fence.acquire('browser', 'nonce-a')).toBe(true);
    expect(fence.acquire('cli', 'nonce-b')).toBe(false);
    expect(fence.current()).toMatchObject({ owner: 'browser', nonce: 'nonce-a', generation: 1 });
  });

  it('release requires the exact owner and nonce', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-fence-'));
    const fence = new FileFence(dir);
    fence.acquire('browser', 'nonce-a');
    expect(fence.release('cli', 'nonce-a')).toBe(false);
    expect(fence.release('browser', 'wrong')).toBe(false);
    expect(fence.release('browser', 'nonce-a')).toBe(true);
    expect(fence.current()).toBeNull();
  });

  it('increments generation across acquires', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-fence-'));
    const fence = new FileFence(dir);
    fence.acquire('browser', 'nonce-a');
    fence.release('browser', 'nonce-a');
    fence.acquire('cli', 'nonce-b');
    expect(fence.current()?.generation).toBe(2);
  });

  it('treats a lock directory without metadata as uncertain and fails closed', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-fence-'));
    mkdirSync(join(dir, 'lock'));
    const fence = new FileFence(dir);
    expect(fence.isUncertain()).toBe(true);
    expect(fence.current()).toBeNull();
    expect(fence.acquire('browser', 'nonce-a')).toBe(false);
  });
});
