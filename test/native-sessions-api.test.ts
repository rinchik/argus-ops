import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function harness() {
  dir = mkdtempSync(join(tmpdir(), 'argus-native-sessions-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running' }),
    startedAtMs: Date.now(),
    nativeSessionDir: join(dir, 'sessions'),
  });
  return app;
}

describe('native sessions API (05.1)', () => {
  it('creates, lists, reads, renames, forks, and resumes with opaque refs', async () => {
    const app = await harness();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/native-sessions',
        payload: { projectScope: '/synthetic/project', title: 'first' },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as { ref: string; parentRef: null };
      expect(body.ref).toMatch(/^ns_/);
      expect(body.parentRef).toBeNull();

      const list = await app.inject({
        method: 'GET',
        url: '/v1/native-sessions?projectScope=/synthetic/project',
      });
      expect((list.json() as { items: unknown[] }).items).toHaveLength(1);
      const otherScope = await app.inject({
        method: 'GET',
        url: '/v1/native-sessions?projectScope=/elsewhere',
      });
      expect((otherScope.json() as { items: unknown[] }).items).toHaveLength(0);

      const rename = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${body.ref}/rename`,
        payload: { title: 'renamed' },
      });
      expect(rename.statusCode).toBe(200);

      const forked = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${body.ref}/fork`,
      });
      expect(forked.statusCode).toBe(201);
      expect((forked.json() as { parentRef: string }).parentRef).toBe(body.ref);

      const resume = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${body.ref}/resume`,
      });
      expect(resume.statusCode).toBe(200);
      // Resume is idempotent while no turn is active; the
      // busy guard is a live queued/running task, not the
      // sticky flag (R.20).
      const again = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${body.ref}/resume`,
      });
      expect(again.statusCode).toBe(200);

      const missing = await app.inject({ method: 'GET', url: '/v1/native-sessions/ns_nope' });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('survives restart: mapping persists and reads message counts from session files', async () => {
    const app = await harness();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/native-sessions',
        payload: { title: 'persisted' },
      });
      const { ref } = created.json() as { ref: string };
      const row = store.listNativeSessions({})[0]!;
      // Simulate a native session file for the mapped native id.
      const sessionDir = join(dir, 'sessions');
      const { mkdirSync } = await import('node:fs');
      mkdirSync(sessionDir, { recursive: true });
      writeFileSync(
        join(sessionDir, `${row.native_id}.jsonl`),
        [
          JSON.stringify({ type: 'session', version: 3, id: row.native_id }),
          JSON.stringify({ type: 'message', role: 'user' }),
          JSON.stringify({ type: 'message', role: 'assistant' }),
        ].join('\n') + '\n',
      );
      const read = await app.inject({ method: 'GET', url: `/v1/native-sessions/${ref}` });
      expect((read.json() as { messageCount: number }).messageCount).toBe(2);
    } finally {
      await app.close();
    }
  });
});

describe('native session reconciliation (04.9e7c)', () => {
  it('maps existing session files with stable refs and rejects missing-file resume', async () => {
    const app = await harness();
    try {
      const sessionDir = join(dir, 'sessions');
      const { mkdirSync } = await import('node:fs');
      mkdirSync(sessionDir, { recursive: true });
      writeFileSync(
        join(sessionDir, 'seed.jsonl'),
        [
          JSON.stringify({
            type: 'session',
            version: 3,
            id: 'seed-header-1',
            timestamp: '2026-12-26T00:00:00Z',
          }),
          JSON.stringify({ type: 'message', role: 'user', content: 'seeded' }),
          '',
        ].join('\n'),
      );
      const list = await app.inject({ method: 'GET', url: '/v1/native-sessions' });
      const items = (list.json() as { items: { ref: string; messageCount: number | null }[] })
        .items;
      expect(items).toHaveLength(1);
      expect(items[0]?.messageCount).toBe(1);
      expect(items[0]?.ref).toMatch(/^ns_/);
      // Stable: a second list returns the same ref, no duplicate.
      const again = await app.inject({ method: 'GET', url: '/v1/native-sessions' });
      expect((again.json() as { items: unknown[] }).items).toHaveLength(1);
      expect((again.json() as { items: { ref: string }[] }).items[0]?.ref).toBe(items[0]?.ref);

      // Resume works while the file exists.
      const resumed = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${items[0]?.ref}/resume`,
      });
      expect(resumed.statusCode).toBe(200);

      // Delete the file: resume must fail, never invent a session.
      const { rmSync: remove } = await import('node:fs');
      remove(join(sessionDir, 'seed.jsonl'));
      const missing = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${items[0]?.ref}/resume`,
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
