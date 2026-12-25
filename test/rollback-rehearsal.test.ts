import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('rollback rehearsal (08.4)', () => {
  it('restores a pre-upgrade backup exactly, with no replayed writes', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-rollback-'));
    const live = join(dir, 'live.db');
    const { db, fts5 } = openDatabase(live);
    runMigrations(db, fts5);
    const store = new Store(db, fts5);
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'web-default',
      guildId: null,
    });
    store.close();
    db.close();
    const beforeHash = hashFile(live);

    // Backup, then pilot writes on the upgraded database.
    const backup = join(dir, 'backup.db');
    copyFileSync(live, backup);
    const pilot = openDatabase(live);
    runMigrations(pilot.db, pilot.fts5);
    const pilotStore = new Store(pilot.db, pilot.fts5);
    pilotStore.createConversation({ source: 'web', channelId: 'pilot', guildId: null });
    pilotStore.close();
    pilot.db.close();

    // Rollback: replace the live file with the backup.
    copyFileSync(backup, live);
    expect(hashFile(live)).toBe(beforeHash);
    const restored = openDatabase(live);
    runMigrations(restored.db, restored.fts5);
    const restoredStore = new Store(restored.db, restored.fts5);
    expect(restoredStore.listConversations(10).items).toHaveLength(1);
    expect(restoredStore.listConversations(10).items[0]?.id).toBe(conversation.id);
    restoredStore.close();
    restored.db.close();
  });
});
