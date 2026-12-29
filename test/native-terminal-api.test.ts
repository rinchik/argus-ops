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

describe('native terminal routes (06.3)', () => {
  it('opens, accepts input, and closes through the provider', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-api-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const open = new Set<string>();
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
      terminalProvider: () => ({
        open: (id) => {
          open.add(id);
        },
        input: () => undefined,
        resize: () => undefined,
        close: (id) => open.delete(id),
        active: () => [...open],
        output: () => ({ events: [], nextOffset: 0, exited: false }),
      }),
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-terminals/t-1/open',
          payload: { cwd: '/work' },
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-terminals/t-1/input',
          payload: { data: 'ls\n' },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: '/v1/native-terminals/t-1/close' })).json(),
    ).toEqual({
      closed: true,
    });
  });
});
