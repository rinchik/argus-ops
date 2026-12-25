import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryService } from '../src/memory-service.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('MemoryService synthetic fixture (05.6)', () => {
  it('persists updates across instances and searches', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-memory-'));
    const file = join(dir, 'memory', 'memory.jsonl');
    const first = new MemoryService(file);
    first.update('pref-1', 'prefers dark theme');
    const second = new MemoryService(file);
    expect(second.list()).toHaveLength(1);
    expect(second.search('dark')).toHaveLength(1);
    const updated = second.update('pref-1', 'prefers light theme');
    expect(updated.revision).toBe(2);
    expect(new MemoryService(file).recall('pref-1')?.text).toBe('prefers light theme');
  });
});
