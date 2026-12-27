import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverSessionRows, findSessionFileByHeader } from '../src/session-discovery.js';
import { SessionRegistry } from '../src/session-registry.js';
import { discoverSessions } from '../src/execution-server.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function seedNested(root: string): string {
  const nested = join(root, '2026-12-27', 'nested');
  mkdirSync(nested, { recursive: true });
  const file = join(nested, 'whatever-name.jsonl');
  writeFileSync(
    file,
    JSON.stringify({ type: 'session', version: 3, id: 'nested-1', cwd: '/projects/synth' }) +
      '\n' +
      JSON.stringify({ type: 'message', id: 'm1' }) +
      '\n',
  );
  return file;
}

describe('recursive session discovery (09.1a1)', () => {
  it('finds nested sessions by header id and reports stored cwd', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-nested-sessions-'));
    const file = seedNested(dir);
    expect(findSessionFileByHeader(dir, 'nested-1')).toBe(file);
    const rows = discoverSessionRows(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'nested-1', messageCount: 1, cwd: '/projects/synth' });
    expect(discoverSessions(dir)[0]?.id).toBe('nested-1');
  });

  it('registry lists and resumes nested sessions; no fallback for unknown ids', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-nested-sessions-'));
    seedNested(dir);
    const registry = new SessionRegistry(dir);
    expect(registry.list().map((s) => s.id)).toContain('nested-1');
    expect(registry.resume('nested-1').id).toBe('nested-1');
    expect(findSessionFileByHeader(dir, 'missing')).toBeNull();
    expect(() => registry.resume('missing')).toThrow(/unknown session/);
  });

  it('does not follow symlinked directories outside the root', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-nested-sessions-'));
    const outside = mkdtempSync(join(tmpdir(), 'argus-outside-'));
    writeFileSync(
      join(outside, 'secret.jsonl'),
      JSON.stringify({ type: 'session', id: 'outside-1' }) + '\n',
    );
    symlinkSync(outside, join(dir, 'escape'));
    expect(findSessionFileByHeader(dir, 'outside-1')).toBeNull();
    rmSync(outside, { recursive: true, force: true });
  });
});
