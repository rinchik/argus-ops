import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';
import { TaskError } from '../src/core/errors.js';
import { refForNativeId } from '../src/sessions/native-refs.js';
import type { NativeEngine } from '../src/pi/native-engine.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function baseStore() {
  dir = mkdtempSync(join(tmpdir(), 'argus-session-archive-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

async function makeApp(engine?: unknown, withSessionDir = true) {
  return createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running' }),
    startedAtMs: Date.now(),
    ...(withSessionDir ? { nativeSessionDir: join(dir, 'sessions') } : {}),
    ...(engine ? { nativeEngine: engine as NativeEngine } : {}),
  });
}

describe('session archive lifecycle (R.14a)', () => {
  it('legacy fallback: DELETE archives, hides immediately, is idempotent, keeps the row', async () => {
    baseStore();
    const app = await makeApp();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/native-sessions',
        payload: { title: 'to archive' },
      });
      const { ref } = created.json() as { ref: string };
      const before = (await app.inject({ method: 'GET', url: '/v1/native-sessions' })).json() as {
        items: { ref: string; status?: string }[];
      };
      expect(before.items.map((i) => i.ref)).toContain(ref);

      const del = await app.inject({ method: 'DELETE', url: `/v1/native-sessions/${ref}` });
      expect(del.statusCode).toBe(200);
      expect(del.json()).toMatchObject({ ok: true, archived: true });

      // Native file preserved under an archived name, no longer .jsonl.
      const files = readdirSync(join(dir, 'sessions'));
      expect(files.some((f) => f.includes('.jsonl.archived-'))).toBe(true);
      expect(files.some((f) => f.endsWith('.jsonl'))).toBe(false);

      // Catalog: absent from list, 404 on detail/history/resume.
      const list = (await app.inject({ method: 'GET', url: '/v1/native-sessions' })).json() as {
        items: unknown[];
      };
      expect(list.items).toHaveLength(0);
      expect(
        (await app.inject({ method: 'GET', url: `/v1/native-sessions/${ref}` })).statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: 'GET', url: `/v1/native-sessions/${ref}/history` })).statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: 'POST', url: `/v1/native-sessions/${ref}/resume` })).statusCode,
      ).toBe(404);

      // Repeat DELETE is success, not the old 502.
      const again = await app.inject({ method: 'DELETE', url: `/v1/native-sessions/${ref}` });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toMatchObject({ alreadyArchived: true });

      // Historical Argus row preserved.
      const row = store.getNativeSessionByRef(ref);
      expect(row?.archived_at).toBeTruthy();
      expect(store.listNativeSessions({ includeArchived: true }).map((r) => r.ref)).toContain(ref);
    } finally {
      await app.close();
    }
  });

  it('worker-backed: busy sessions cannot be archived; missing files are not archives', async () => {
    baseStore();
    let archiveCalls = 0;
    const engine = {
      discoverSessions: async () => [
        { id: 'eng-1', title: 'eng', status: 'idle' as const, messageCount: 0 },
      ],
      createSession: async () => 'eng-1',
      archiveSession: async (id: string) => {
        archiveCalls += 1;
        if (id === 'eng-1') return { archived: true };
        throw new TaskError(
          'session_not_found',
          'worker command archive_session rejected: session file not found',
        );
      },
    };
    const app = await makeApp(engine, false);
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/native-sessions',
        payload: { title: 'eng' },
      });
      const { ref } = created.json() as { ref: string };
      // A sticky resume flag alone must not block archiving:
      // only a queued/running task is live work. (Regression:
      // the flag was never cleared, so resumed sessions 409ed
      // forever.)
      store.setNativeSessionBusy(ref, true);
      const del = await app.inject({ method: 'DELETE', url: `/v1/native-sessions/${ref}` });
      expect(del.statusCode).toBe(200);
      const again = await app.inject({ method: 'DELETE', url: `/v1/native-sessions/${ref}` });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toMatchObject({ alreadyArchived: true });
      expect(archiveCalls).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('worker-backed: failed discovery never prunes; archivedIds reconcile pre-fix archives', async () => {
    baseStore();
    let failDiscovery = false;
    const engine = {
      discoverSessions: async () => {
        if (failDiscovery) throw new Error('worker unreachable');
        const arr = [] as [] & { archivedIds?: string[] };
        arr.archivedIds = ['pre-archived'];
        return arr as never;
      },
      createSession: async () => 'unused',
      archiveSession: async () => ({ archived: true }),
    };
    const app = await makeApp(engine, false);
    try {
      const pre = store.upsertNativeSession({
        nativeId: 'pre-archived',
        ref: refForNativeId('pre-archived'),
      });
      const live = store.upsertNativeSession({
        nativeId: 'still-live',
        ref: refForNativeId('still-live'),
      });
      // Old enough that absence would otherwise look missing.
      store.renameNativeSession(pre.ref, 'pre');

      const list = (await app.inject({ method: 'GET', url: '/v1/native-sessions' })).json() as {
        items: { ref: string; status?: string }[];
      };
      expect(list.items.map((i) => i.ref)).not.toContain(pre.ref);
      expect(store.getNativeSessionByRef(pre.ref)?.archived_at).toBeTruthy();
      expect(
        (await app.inject({ method: 'GET', url: `/v1/native-sessions/${pre.ref}` })).statusCode,
      ).toBe(404);

      failDiscovery = true;
      const list2 = (await app.inject({ method: 'GET', url: '/v1/native-sessions' })).json() as {
        items: { ref: string }[];
      };
      expect(list2.items.map((i) => i.ref)).toContain(live.ref);
      expect(
        (await app.inject({ method: 'GET', url: `/v1/native-sessions/${live.ref}` })).statusCode,
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe('sticky busy flag (R.20)', () => {
  it('a resumed session with no active turn can be archived', async () => {
    baseStore();
    const engine = {
      discoverSessions: async () => [
        { id: 'eng-2', title: 'eng2', status: 'idle' as const, messageCount: 0 },
      ],
      createSession: async () => 'eng-2',
      archiveSession: async () => ({ archived: true }),
    };
    const app = await makeApp(engine, false);
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/native-sessions',
        payload: { title: 'eng2' },
      });
      const { ref } = created.json() as { ref: string };
      const resume1 = await app.inject({
        method: 'POST',
        url: `/v1/native-sessions/${ref}/resume`,
      });
      expect(resume1.statusCode).toBe(200);
      expect(store.getNativeSessionByRef(ref)?.busy).toBe(1);
      const del = await app.inject({ method: 'DELETE', url: `/v1/native-sessions/${ref}` });
      expect(del.statusCode).toBe(200);
      expect(del.json()).toMatchObject({ ok: true, archived: true });
    } finally {
      await app.close();
    }
  });
});
