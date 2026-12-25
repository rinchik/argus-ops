import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileSessionManager as SessionManager } from '../src/sessions/file-registry.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('SessionManager (04.2)', () => {
  it('creates, lists, and enforces one active turn per session', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    const manager = new SessionManager(dir);
    const session = manager.create();
    expect(session.messageCount).toBe(0);
    manager.beginTurn(session.id, 'owner-a');
    expect(() => manager.beginTurn(session.id, 'owner-b')).toThrow(/already has an active turn/);
    manager.endTurn(session.id, 'owner-b');
    expect(manager.list()[0]?.activeTurnOwner).toBe('owner-a');
    manager.endTurn(session.id, 'owner-a');
    expect(manager.list()[0]?.activeTurnOwner).toBeNull();
    // History file preserved after idle exit.
    expect(manager.list()).toHaveLength(1);
  });

  it('reads message counts from real session files', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    writeFileSync(
      join(dir, 'abc.jsonl'),
      [
        JSON.stringify({
          type: 'session',
          version: 3,
          id: 'abc',
          timestamp: '2026-01-01T00:00:00Z',
        }),
        JSON.stringify({ type: 'message', role: 'user' }),
        JSON.stringify({ type: 'message', role: 'assistant' }),
      ].join('\n') + '\n',
    );
    const manager = new SessionManager(dir);
    expect(manager.list()).toEqual([
      expect.objectContaining({ id: 'abc', messageCount: 2, activeTurnOwner: null }),
    ]);
  });
});
