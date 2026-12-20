import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * SQLite connection factory.
 *
 * WAL mode for concurrent readers, foreign keys enforced, a busy timeout so
 * brief contention waits instead of failing. FTS5 availability is probed so
 * the migration can degrade gracefully on SQLite builds without it.
 */

export interface OpenedDatabase {
  readonly db: Database.Database;
  readonly fts5: boolean;
}

export function openDatabase(path: string): OpenedDatabase {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  const fts5 = probeFts5(db);
  return { db, fts5 };
}

function probeFts5(db: Database.Database): boolean {
  try {
    db.prepare('CREATE VIRTUAL TABLE argus_fts_probe USING fts5(probe)').run();
    db.prepare('DROP TABLE argus_fts_probe').run();
    return true;
  } catch {
    return false;
  }
}
