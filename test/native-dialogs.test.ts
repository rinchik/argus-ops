import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiServer } from '../src/api/server.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createLogger } from '../src/logging/logger.js';

let dir: string;
let store: Store;
let app: Awaited<ReturnType<typeof createApiServer>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('native dialogs routes (05.7)', () => {
  it('lists pending dialogs and rejects forged answers', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dialogs-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const pending = [{ id: 'd-1', kind: 'confirm', epoch: 1, title: 'Proceed?' }] as const;
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      dialogProvider: () => ({
        pendingList: () => pending,
        answer: (id, epoch) =>
          id === 'd-1' && epoch === 1 ? { ok: true } : { ok: false, reason: 'forged' },
        abortAll: () => 1,
      }),
    });
    expect(
      (await app.inject({ method: 'GET', url: '/v1/native-dialogs' })).json().dialogs,
    ).toHaveLength(1);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-dialogs/answer',
          payload: { dialogId: 'd-1', epoch: 9, answer: true },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-dialogs/answer',
          payload: { dialogId: 'd-1', epoch: 1, answer: true },
        })
      ).statusCode,
    ).toBe(200);
  });
});
