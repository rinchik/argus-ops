import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiServer } from '../src/api/server.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { refForNativeId } from '../src/sessions/native-refs.js';

let dir: string;
let store: Store;
let app: Awaited<ReturnType<typeof createApiServer>> | undefined;

afterEach(async () => {
  await app?.close();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('native session catalog paging', () => {
  it('listAllNativeSessions walks past the 200-row page cap', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-catalog-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    for (let i = 0; i < 250; i += 1) {
      store.upsertNativeSession({
        nativeId: `native-${i}`,
        ref: refForNativeId(`native-${i}`),
      });
    }
    expect(store.listNativeSessions({ limit: 200 }).length).toBe(200);
    expect(store.listAllNativeSessions().length).toBe(250);
  });
});

describe('native history projection (07.4)', () => {
  it('serves history with unknown usage and links tasks to the native turn', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-history-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-9', ref: refForNativeId('native-9') });
    db.prepare(
      `INSERT INTO conversations (id, source, channel_id, created_at, last_activity_at)
       VALUES ('conv-h', 'web', 'web-default', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO tasks (id, conversation_id, source, status, prompt, created_at)
       VALUES ('task-h', 'conv-h', 'web', 'completed', 'history prompt', '2026-01-01T00:00:00.000Z')`,
    ).run();
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
    });
    const history = await app.inject({
      method: 'GET',
      url: `/v1/native-sessions/${refForNativeId('native-9')}/history`,
    });
    expect(history.statusCode).toBe(200);
    expect(history.json()).toMatchObject({ usage: 'unknown', source: 'native' });
    const linked = await app.inject({
      method: 'POST',
      url: `/v1/native-sessions/${refForNativeId('native-9')}/link-task`,
      payload: { taskId: 'task-h' },
    });
    expect(linked.statusCode).toBe(200);
    expect(store.getTask('task-h')?.pi_session_id).toBe('native-9');
  });
});
