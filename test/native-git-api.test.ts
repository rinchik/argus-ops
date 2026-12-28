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

describe('native git routes (06.4)', () => {
  it('serves status and checkout through the provider', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-git-api-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      gitProvider: () => ({
        status: async () => '## main',
        diff: async () => '',
        branches: async () => 'main',
        checkout: async () => 'Switched to branch',
        addWorktree: async () => 'Preparing worktree',
        removeWorktree: async () => 'removed',
      }),
    });
    expect(
      (await app.inject({ method: 'GET', url: '/v1/native-git/status?repo=/work' })).json(),
    ).toEqual({
      status: '## main',
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-git/checkout',
          payload: { repo: '/work', branch: 'main' },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/native-git/status' })).statusCode).toBe(
      400,
    );
  });
});
