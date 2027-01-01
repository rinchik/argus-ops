import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';

let dir: string;
let store: Store;
let db: ReturnType<typeof openDatabase>['db'];

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function seed() {
  dir = mkdtempSync(join(tmpdir(), 'argus-bridge-lookup-'));
  const opened = openDatabase(join(dir, 'test.db'));
  db = opened.db;
  runMigrations(db, opened.fts5);
  store = new Store(db, opened.fts5);
  // Populate: many unrelated commands plus submits for one task
  // and one session, with distinct timestamps.
  const insert = db.prepare(
    `INSERT INTO bridge_commands (id, run_id, op, payload_digest, payload_json, epoch, status, created_at, expires_at)
     VALUES (?, ?, ?, 'd', ?, 0, 'done', ?, '2999-01-01T00:00:00.000Z')`,
  );
  for (let i = 0; i < 200; i += 1) {
    insert.run(
      `other-${i}`,
      `run-other-${i}`,
      'state',
      '{}',
      `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
    );
  }
  insert.run(
    's1',
    'run-old',
    'submit',
    JSON.stringify({ taskId: 'task-1', sessionId: 'sess-1' }),
    '2026-01-02T00:00:00.000Z',
  );
  insert.run(
    's2',
    'run-new',
    'submit',
    JSON.stringify({ taskId: 'task-1', sessionId: 'sess-1' }),
    '2026-01-03T00:00:00.000Z',
  );
  insert.run(
    's3',
    'run-other-task',
    'submit',
    JSON.stringify({ taskId: 'task-2', sessionId: 'sess-2' }),
    '2026-01-04T00:00:00.000Z',
  );
}

describe('bridge submit lookups', () => {
  it('use indexed searches, not table scans', () => {
    seed();
    const plans = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT run_id FROM bridge_commands WHERE op = 'submit' AND json_extract(payload_json, '$.taskId') = ? ORDER BY created_at DESC LIMIT 1",
      )
      .all('task-1') as { detail: string }[];
    const sessionPlans = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT run_id FROM bridge_commands WHERE op = 'submit' AND json_extract(payload_json, '$.sessionId') = ? ORDER BY created_at DESC LIMIT 1",
      )
      .all('sess-1') as { detail: string }[];
    for (const plan of [...plans, ...sessionPlans]) {
      expect(plan.detail).toMatch(/SEARCH bridge_commands/);
      expect(plan.detail).not.toMatch(/SCAN bridge_commands/);
      expect(plan.detail).not.toMatch(/USE TEMP B-TREE/);
    }
  });

  it('return the newest submit for a task and for a session', () => {
    seed();
    expect(store.submitRunForTask('task-1')).toBe('run-new');
    expect(store.submitRunForTask('missing')).toBeNull();
    expect(store.latestSubmitRunForSession('sess-1')).toBe('run-new');
    expect(store.latestSubmitRunForSession('sess-2')).toBe('run-other-task');
  });
});
