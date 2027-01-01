import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('legacy migration preservation (07.1)', () => {
  it('upgrades a v2 fixture without losing or rewriting rows', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-migrate-'));
    const { db, fts5 } = openDatabase(join(dir, 'legacy.db'));
    // Build a v2 database exactly as the 1.x baseline had it.
    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL
      );
    `);
    for (const migration of MIGRATIONS.filter((m) => m.version <= 2)) {
      db.transaction(() => {
        migration.up(db, { fts5 });
        db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        ).run(migration.version, migration.name, '2026-01-01T00:00:00.000Z');
      })();
    }
    db.prepare(
      `INSERT INTO conversations (id, source, channel_id, guild_id, title, created_at, last_activity_at)
       VALUES ('conv-1', 'discord', 'chan-1', 'guild-1', 'Legacy', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO tasks (id, conversation_id, source, status, prompt, result, error, pi_session_id, model,
        follow_up_count, created_at, started_at, finished_at, duration_ms,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
       VALUES ('task-1', 'conv-1', 'discord', 'completed', 'legacy prompt', 'legacy result', NULL,
        'pi-session-1', 'local-model', 2, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:01.000Z',
        '2026-01-01T00:00:05.000Z', 4000, 100, 50, 10, 5)`,
    ).run();
    db.prepare(
      `INSERT INTO messages (conversation_id, task_id, role, content, created_at)
       VALUES ('conv-1', 'task-1', 'assistant', 'legacy answer', '2026-01-01T00:00:05.000Z')`,
    ).run();

    const result = runMigrations(db, fts5);
    expect(result.latestVersion).toBe(19);
    expect(result.applied).toEqual([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get('task-1') as Record<
      string,
      unknown
    >;
    expect(task.status).toBe('completed');
    expect(task.input_tokens).toBe(100);
    expect(task.cache_write_tokens).toBe(5);
    expect(task.model).toBe('local-model');
    const message = db
      .prepare('SELECT * FROM messages WHERE content = ?')
      .get('legacy answer') as Record<string, unknown>;
    expect(message.content).toBe('legacy answer');
    expect(message.task_id).toBe('task-1');
    const violations = db.prepare('PRAGMA foreign_key_check').all();
    expect(violations).toEqual([]);
    // Idempotent: a second run applies nothing.
    expect(runMigrations(db, fts5).applied).toEqual([]);
    db.close();
  });
});
