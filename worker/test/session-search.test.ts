import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { searchSessionHistory } from '../src/session-search.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function seed(): void {
  dir = mkdtempSync(join(tmpdir(), 'argus-search-'));
  mkdirSync(join(dir, '2026-12-29'), { recursive: true });
  writeFileSync(
    join(dir, '2026-12-29', 's1.jsonl'),
    [
      JSON.stringify({ type: 'session', version: 3, id: 's1', cwd: '/projects/synth' }),
      JSON.stringify({
        type: 'message',
        id: 'e1',
        parentId: null,
        timestamp: '2026-12-29T10:00:00.000Z',
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Fix the zebra migration please' }],
        },
      }),
      JSON.stringify({
        type: 'message',
        id: 'e2',
        parentId: 'e1',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Done, zebra is fixed' }] },
      }),
      JSON.stringify({
        type: 'message',
        id: 'e3',
        parentId: 'e2',
        message: { role: 'toolResult', content: [{ type: 'text', text: 'zebra in tool output' }] },
      }),
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(dir, 's2.jsonl'),
    [
      JSON.stringify({ type: 'session', version: 3, id: 's2', cwd: '/projects/other' }),
      JSON.stringify({
        type: 'message',
        id: 'f1',
        parentId: null,
        message: { role: 'user', content: [{ type: 'text', text: 'unrelated topic' }] },
      }),
    ].join('\n') + '\n',
  );
}

describe('native history search (P.4e)', () => {
  it('finds user and assistant matches across nested files, not tool results', () => {
    seed();
    const matches = searchSessionHistory(dir, 'ZEBRA');
    expect(matches.map((m) => m.entryId)).toEqual(['e1', 'e2']);
    expect(matches[0]).toMatchObject({ sessionId: 's1', role: 'user' });
    expect(matches[0]?.snippet).toContain('zebra');
    expect(matches[0]?.timestamp).toBe('2026-12-29T10:00:00.000Z');
  });

  it('returns nothing for short queries and caps results', () => {
    seed();
    expect(searchSessionHistory(dir, 'z')).toEqual([]);
    expect(searchSessionHistory(dir, 'zebra', { maxMatches: 1 })).toHaveLength(1);
    expect(searchSessionHistory(dir, 'no-such-term')).toEqual([]);
  });
});
