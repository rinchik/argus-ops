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

describe('native files routes (06.1)', () => {
  it('exposes only opaque handles and denies provider errors', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-files-api-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
      fileProvider: () => ({
        rootHandles: () => [
          { name: 'project', handle: 'opaque-1', kind: 'directory', sizeBytes: null },
        ],
        list: () => [{ name: 'hello.txt', handle: 'opaque-2', kind: 'file', sizeBytes: 5 }],
        read: () => ({ handle: 'opaque-2', content: 'hello', sizeBytes: 5 }),
        write: () => undefined,
        readBytes: () => ({
          handle: 'opaque-2',
          bytes: Buffer.from([0x89, 0x50, 0x00, 0xff]),
          sizeBytes: 4,
        }),
        writeBytes: () => undefined,
        create: (_parentHandle: string, name: string) => {
          if (name === 'exists.bin') throw new Error('file already exists');
          return { handle: `opaque-${name}`, name };
        },
        move: () => undefined,
        remove: () => undefined,
      }),
    });
    const roots = await app.inject({ method: 'GET', url: '/v1/native-files/roots' });
    expect(roots.json().roots[0].handle).toBe('opaque-1');
    expect(JSON.stringify(roots.json())).not.toContain('/tmp');
    const listed = await app.inject({ method: 'GET', url: '/v1/native-files/opaque-1' });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().entries[0].name).toBe('hello.txt');
    // Byte-exact download preserves NUL/high bytes and sets a
    // safe content type (P.3d).
    const downloaded = await app.inject({
      method: 'GET',
      url: '/v1/native-files/opaque-2/download',
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers['x-content-type-options']).toBe('nosniff');
    expect(downloaded.rawPayload).toEqual(Buffer.from([0x89, 0x50, 0x00, 0xff]));
    // Upload creates under the parent handle; duplicates 409.
    const uploaded = await app.inject({
      method: 'POST',
      url: '/v1/native-files/opaque-1/upload',
      payload: { name: 'new.bin', data: Buffer.from([1, 2]).toString('base64') },
    });
    expect(uploaded.statusCode).toBe(200);
    expect(uploaded.json()).toMatchObject({ ok: true, name: 'new.bin' });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/native-files/opaque-1/upload',
      payload: { name: 'exists.bin', data: Buffer.from([1]).toString('base64') },
    });
    expect(duplicate.statusCode).toBe(409);
  });
});
