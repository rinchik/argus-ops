import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryService } from '../src/memory-service.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function fixture(): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-memory-'));
  writeFileSync(
    join(dir, 'MEMORY.md'),
    '# Memory\n\n<!-- 2026-01-01 10:00:00 [a1] -->\nPrefers dark theme\n',
  );
  mkdirSync(join(dir, 'daily'), { recursive: true });
  writeFileSync(join(dir, 'daily', '2026-12-28.md'), 'Daily log entry about the deploy.\n');
  return dir;
}

describe('MemoryService (pi-memory markdown store)', () => {
  it('lists MEMORY, SCRATCHPAD and daily files', () => {
    const root = fixture();
    const service = new MemoryService(root);
    const ids = service.list().map((r) => r.id);
    expect(ids).toContain('MEMORY.md');
    expect(ids).toContain('daily/2026-12-28.md');
    expect(service.recall('MEMORY.md')?.text).toContain('dark theme');
  });

  it('searches across files', () => {
    const root = fixture();
    expect(new MemoryService(root).search('deploy')).toHaveLength(1);
    expect(new MemoryService(root).search('missing')).toHaveLength(0);
  });

  it('appends in the extension entry format and persists', () => {
    const root = fixture();
    const service = new MemoryService(root);
    const record = service.update('MEMORY.md', 'Now prefers light theme.');
    expect(record.id).toBe('MEMORY.md');
    expect(readFileSync(join(root, 'MEMORY.md'), 'utf8')).toContain('Now prefers light theme.');
    expect(new MemoryService(root).recall('MEMORY.md')?.text).toContain('light theme');
  });

  it('creates a daily file on append', () => {
    const root = fixture();
    new MemoryService(root).update('daily/2026-12-29.md', 'New day entry.');
    expect(existsSync(join(root, 'daily', '2026-12-29.md'))).toBe(true);
  });

  it('rejects arbitrary paths', () => {
    const root = fixture();
    const service = new MemoryService(root);
    expect(() => service.update('../evil.md', 'x')).toThrow();
    expect(() => service.update('/etc/passwd', 'x')).toThrow();
    expect(service.recall('../evil.md')).toBeNull();
    // Recall returns the full record, not the 4000-char list
    // excerpt (P.4d).
    const long = 'x'.repeat(9000);
    service.update('daily/2026-12-29.md', long);
    expect(service.recall('daily/2026-12-29.md')?.text).toContain(long);
    expect(
      service.list().find((r) => r.id === 'daily/2026-12-29.md')?.text.length,
    ).toBeLessThanOrEqual(4000);
  });
});
