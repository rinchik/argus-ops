import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSessionHistory } from '../src/session-history.js';
import { discoverSessionRows } from '../src/session-discovery.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function seed(): void {
  dir = mkdtempSync(join(tmpdir(), 'argus-history-'));
  const nested = join(dir, '2026-12-28');
  mkdirSync(nested, { recursive: true });
  writeFileSync(
    join(nested, 's1.jsonl'),
    [
      JSON.stringify({
        type: 'session',
        version: 3,
        id: 's1',
        cwd: '/projects/synth',
        timestamp: '2026-12-28T10:00:00.000Z',
      }),
      JSON.stringify({
        type: 'message',
        id: 'e1',
        parentId: null,
        timestamp: '2026-12-28T10:01:00.000Z',
        message: { role: 'user', content: [{ type: 'text', text: 'hello pi' }] },
      }),
      JSON.stringify({
        type: 'message',
        id: 'e2',
        parentId: 'e1',
        timestamp: '2026-12-28T10:02:00.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi back' }] },
      }),
      JSON.stringify({ type: 'session_name', id: 'e3', parentId: 'e2', name: 'Synth chat' }),
    ].join('\n') + '\n',
  );
}

describe('session history projection (UI.2a)', () => {
  it('returns stable entries, leaf and real name; paginates with before', () => {
    seed();
    const history = readSessionHistory(dir, 's1');
    expect(history).toMatchObject({
      sessionId: 's1',
      cwd: '/projects/synth',
      leafId: 'e3',
      hasMore: false,
    });
    expect(history?.entries.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(history?.entries[1]).toMatchObject({ parentId: 'e1', role: 'assistant' });
    expect(readSessionHistory(dir, 's1', { before: 'e2' })?.entries.map((e) => e.id)).toEqual([
      'e1',
    ]);
    expect(readSessionHistory(dir, 'missing')).toBeNull();
    expect(discoverSessionRows(dir)[0]).toMatchObject({
      id: 's1',
      title: 'Synth chat',
      updatedAt: '2026-12-28T10:02:00.000Z',
    });
  });
});
