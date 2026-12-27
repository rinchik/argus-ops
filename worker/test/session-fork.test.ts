import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSessionFile, forkSessionFile } from '../src/session-fork.js';

function seed(sessionDir: string, id: string): string {
  const nested = join(sessionDir, '2026-12-27');
  mkdirSync(nested, { recursive: true });
  const path = join(nested, `${id}.jsonl`);
  writeFileSync(
    path,
    [
      JSON.stringify({ type: 'session', id, cwd: '/synthetic' }),
      JSON.stringify({ type: 'message', role: 'user', content: 'hello' }),
      '',
    ].join('\n'),
    'utf8',
  );
  return path;
}

describe('forkSessionFile', () => {
  it('copies nested history with a new header id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'argus-fork-'));
    seed(dir, 'source-1');
    const forked = forkSessionFile(dir, 'source-1');
    expect(forked.sessionId).not.toBe('source-1');
    expect(forked.sessionPath).toContain(dir);
    const lines = readFileSync(forked.sessionPath, 'utf8').trim().split('\n');
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ type: 'session', id: forked.sessionId });
    expect(lines[1]).toContain('hello');
    expect(findSessionFile(dir, forked.sessionId)).toBe(forked.sessionPath);
  });

  it('rejects unknown sessions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'argus-fork-'));
    expect(() => forkSessionFile(dir, 'missing')).toThrow('not found');
  });
});
