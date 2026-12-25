import { existsSync, mkdtempSync, readFileSync, rmSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { FileFence } from '../src/sessions/fence.js';
import { ProfileOwnership } from '../src/sessions/profile-ownership.js';

/** Minimal shared-file memory reader mirroring the worker
 *  fixture format (JSONL, last write wins). */
function sharedMemory(file: string): {
  recall(id: string): { id: string; text: string; revision: number } | null;
  update(id: string, text: string): void;
} {
  const read = () => {
    const byId = new Map<string, { id: string; text: string; revision: number }>();
    if (!existsSync(file)) return byId;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const parsed = JSON.parse(line) as { id: string; text: string; revision: number };
      byId.set(parsed.id, parsed);
    }
    return byId;
  };
  return {
    recall: (id) => read().get(id) ?? null,
    update: (id, text) => {
      mkdirSync(join(file, '..'), { recursive: true });
      appendFileSync(
        file,
        `${JSON.stringify({ id, text, revision: (read().get(id)?.revision ?? 0) + 1 })}\n`,
      );
    },
  };
}

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/**
 * Synthetic CLI -> browser -> CLI -> browser round-trip
 * (task 05.8) using the real FileFence journal and the
 * shared-file memory fixture. Live CLI parity on the real
 * profile remains blocked (04.9/09.3).
 */
describe('profile handoff round-trip (05.8)', () => {
  it('alternates ownership while shared memory stays visible to both sides', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-handoff-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const fence = new FileFence(join(dir, 'fence'));
    const ownership = new ProfileOwnership(store, fence);
    const memoryFile = join(dir, 'shared', 'memory.jsonl');

    // CLI acquires and writes a record.
    ownership.acquire('cli', 'cli-nonce-1');
    expect(ownership.canDispatch()).toBe(false);
    sharedMemory(memoryFile).update('fact-1', 'written by CLI');

    // CLI releases; browser acquires and sees the record.
    ownership.release();
    ownership.acquire('browser', 'browser-nonce-1');
    expect(ownership.canDispatch()).toBe(true);
    expect(sharedMemory(memoryFile).recall('fact-1')?.text).toBe('written by CLI');
    sharedMemory(memoryFile).update('fact-1', 'updated by browser');

    // Back to CLI: prior context preserved, revision advanced.
    ownership.release();
    ownership.acquire('cli', 'cli-nonce-2');
    const seen = sharedMemory(memoryFile).recall('fact-1');
    expect(seen?.text).toBe('updated by browser');
    expect(seen?.revision).toBe(2);
  });
});
