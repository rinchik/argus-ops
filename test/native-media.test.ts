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

describe('native media routes (06.2)', () => {
  it('stages raw bytes and downloads as attachment with nosniff', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-media-api-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const staged = new Map<string, { mimeType: string; data: Buffer }>();
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      mediaProvider: () => ({
        stage: (taskId, data) => {
          const id = `${taskId}-1`;
          staged.set(id, { mimeType: 'text/plain', data });
          return {
            id,
            taskId,
            mimeType: 'text/plain',
            sizeBytes: data.length,
            sha256: 'sha256:fake',
          };
        },
        read: (_taskId, id) => {
          const entry = staged.get(id);
          if (!entry) throw new Error('not found');
          return entry;
        },
      }),
    });
    const upload = await app.inject({
      method: 'POST',
      url: '/v1/native-media/task-1',
      payload: Buffer.from('hello'),
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(upload.statusCode).toBe(201);
    const download = await app.inject({ method: 'GET', url: '/v1/native-media/task-1/task-1-1' });
    expect(download.statusCode).toBe(200);
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.payload).toBe('hello');
  });
});
