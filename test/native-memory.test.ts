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

describe('native memory routes (05.6)', () => {
  it('lists, recalls, and updates through the provider', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-memory-api-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const records = new Map<
      string,
      { id: string; text: string; revision: number; updatedAt: string }
    >();
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      memoryProvider: () => ({
        list: () => [...records.values()],
        search: (q) => [...records.values()].filter((r) => r.text.includes(q)),
        recall: (id) => records.get(id) ?? null,
        update: (id, text) => {
          const record = {
            id,
            text,
            revision: (records.get(id)?.revision ?? 0) + 1,
            updatedAt: new Date().toISOString(),
          };
          records.set(id, record);
          return record;
        },
      }),
    });
    const update = await app.inject({
      method: 'POST',
      url: '/v1/native-memory/update',
      payload: { id: 'm-1', text: 'synthetic fact' },
    });
    expect(update.statusCode).toBe(202);
    expect((await app.inject({ method: 'GET', url: '/v1/native-memory/m-1' })).statusCode).toBe(
      200,
    );
    expect((await app.inject({ method: 'GET', url: '/v1/native-memory/nope' })).statusCode).toBe(
      404,
    );
    expect(
      (await app.inject({ method: 'GET', url: '/v1/native-memory?q=synthetic' })).json().records,
    ).toHaveLength(1);
  });
});
