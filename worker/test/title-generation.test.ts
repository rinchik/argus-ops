import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { boundedSessionExcerpt, validateTitle } from '../src/title-generation.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('title generation helpers (P.4c)', () => {
  it('validates titles and bounds session excerpts', () => {
    expect(validateTitle('  "Fix the login bug"  ')).toBe('Fix the login bug');
    expect(() => validateTitle('   ')).toThrow(/invalid title/);
    expect(() => validateTitle('x'.repeat(81))).toThrow(/invalid title/);

    dir = mkdtempSync(join(tmpdir(), 'argus-title-'));
    const sessions = join(dir, 'sessions');
    mkdirSync(sessions, { recursive: true });
    writeFileSync(
      join(sessions, 's1.jsonl'),
      [
        JSON.stringify({ type: 'session', id: 's1', version: 3, cwd: dir }),
        JSON.stringify({
          type: 'message',
          id: 'm1',
          message: { role: 'user', content: [{ type: 'text', text: 'Please fix the login bug' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'm2',
          parentId: 'm1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Looking into it' }] },
        }),
      ].join('\n'),
    );
    const excerpt = boundedSessionExcerpt(sessions, 's1');
    expect(excerpt).toContain('Please fix the login bug');
    expect(excerpt.length).toBeLessThanOrEqual(2000);
    expect(() => boundedSessionExcerpt(sessions, 'missing')).toThrow(/not found/);
  });
});
