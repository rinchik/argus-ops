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

describe('native actions (06.5)', () => {
  it('accepts approved local model changes and denies cloud/unapproved/unpinned actions', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-actions-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const applied: string[] = [];
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      allowedModels: ['local-model-1'],
      nativeActionApprove: () => true,
      nativeActionApply: (_action, detail) => {
        applied.push(detail);
      },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-actions',
          payload: { action: 'set-default-model', model: 'local-model-1' },
        })
      ).statusCode,
    ).toBe(202);
    expect(applied).toEqual(['local-model-1']);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-actions',
          payload: { action: 'set-default-model', model: 'cloud-gpt' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-actions',
          payload: { action: 'package-install', name: 'pkg', version: 'latest', reviewed: true },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/native-actions',
          payload: { action: 'package-install', name: 'pkg', version: '1.2.3', reviewed: false },
        })
      ).statusCode,
    ).toBe(400);
  });
});
