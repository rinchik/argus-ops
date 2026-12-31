import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readInactiveSessionSnapshot } from '../src/session-snapshot.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function writeSession(id: string, lines: string[]): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-snapshot-'));
  mkdirSync(join(dir, 'sessions'), { recursive: true });
  const file = join(dir, 'sessions', `${id}.jsonl`);
  writeFileSync(
    file,
    JSON.stringify({ type: 'session', id, cwd: '/synthetic' }) + '\n' + lines.join('\n') + '\n',
  );
  return join(dir, 'sessions');
}

describe('readInactiveSessionSnapshot (passive state reads)', () => {
  it('derives last model and thinking level from the file without touching Pi', () => {
    const sessionDir = writeSession('sess-b', [
      JSON.stringify({
        id: 'e1',
        parentId: null,
        type: 'model_change',
        provider: 'ollama',
        modelId: 'old-1',
      }),
      JSON.stringify({
        id: 'e2',
        parentId: 'e1',
        type: 'thinking_level_change',
        thinkingLevel: 'high',
      }),
      JSON.stringify({
        id: 'e3',
        parentId: 'e2',
        type: 'message',
        message: { role: 'assistant', provider: 'ollama', model: 'new-1', content: 'hi' },
      }),
      JSON.stringify({ id: 'e4', parentId: 'e3', type: 'compaction', summary: 's' }),
    ]);
    const snap = readInactiveSessionSnapshot(sessionDir, 'sess-b');
    expect(snap).toMatchObject({
      sessionId: 'sess-b',
      active: false,
      passive: true,
      model: { provider: 'ollama', id: 'new-1' },
      thinkingLevel: 'high',
      messageCount: 1,
      compactionCount: 1,
    });
    // Live-only fields must stay absent so callers do not
    // mistake an inactive snapshot for live state.
    expect(snap).not.toHaveProperty('isCompacting');
    expect(snap).not.toHaveProperty('contextUsage');
  });

  it('returns null for a missing session file', () => {
    const sessionDir = writeSession('sess-a', []);
    expect(readInactiveSessionSnapshot(sessionDir, 'no-such-session')).toBeNull();
  });
});
