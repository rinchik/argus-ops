import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';
import {
  canonicalActionDigest,
  consumeGrant,
  decideApproval,
  requestApproval,
} from '../src/tasks/approvals.js';
import { enqueueCommand } from '../src/bridge/commands.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function freshStore(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-approvals-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('approval grants (04.5)', () => {
  it('consumes an approved grant exactly once', () => {
    const s = freshStore();
    const grant = requestApproval(s, {
      taskId: null,
      action: 'rm -rf /tmp/x',
      epoch: 1,
      runId: 'run-1',
      ttlMs: 60_000,
    });
    expect(decideApproval(s, grant.id, 'approved', 'owner')).toBe(true);
    const digest = canonicalActionDigest('rm -rf /tmp/x');
    expect(consumeGrant(s, grant.id, { digest, epoch: 1, runId: 'run-1' })).toBe(true);
    expect(consumeGrant(s, grant.id, { digest, epoch: 1, runId: 'run-1' })).toBe(false);
  });

  it('denies forged digests, wrong epoch/run, expired, and pending grants', () => {
    const s = freshStore();
    const grant = requestApproval(s, {
      taskId: null,
      action: 'edit file',
      epoch: 1,
      runId: 'run-1',
      ttlMs: 60_000,
    });
    const digest = canonicalActionDigest('edit file');
    expect(consumeGrant(s, grant.id, { digest, epoch: 1, runId: 'run-1' })).toBe(false); // pending
    decideApproval(s, grant.id, 'approved', 'owner');
    expect(consumeGrant(s, grant.id, { digest: '00'.repeat(32), epoch: 1, runId: 'run-1' })).toBe(
      false,
    );
    expect(consumeGrant(s, grant.id, { digest, epoch: 2, runId: 'run-1' })).toBe(false);
    expect(consumeGrant(s, grant.id, { digest, epoch: 1, runId: 'run-2' })).toBe(false);
    expect(consumeGrant(s, grant.id, { digest, epoch: 1, runId: 'run-1' })).toBe(true);

    const expired = requestApproval(s, {
      taskId: null,
      action: 'old',
      epoch: 1,
      runId: 'run-1',
      ttlMs: -1,
    });
    decideApproval(s, expired.id, 'approved', 'owner');
    expect(
      consumeGrant(s, expired.id, {
        digest: canonicalActionDigest('old'),
        epoch: 1,
        runId: 'run-1',
      }),
    ).toBe(false);
  });

  it('historical approvals stay readable but are never consumable', () => {
    const s = freshStore();
    const legacy = s.createApproval({ taskId: null, action: 'legacy action' });
    expect(legacy.action_digest).toBeNull();
    expect(s.listApprovals('')).toEqual([]);
    expect(
      consumeGrant(s, legacy.id, {
        digest: canonicalActionDigest('legacy action'),
        epoch: 1,
        runId: 'run-1',
      }),
    ).toBe(false);
  });

  it('session-scoped pending list resolves opaque refs to distinct native session ids', async () => {
    const s = freshStore();
    // Browser refs are opaque and deliberately different from
    // the native Pi session ids carried by submit payloads and
    // task pi_session_id values.
    s.upsertNativeSession({ nativeId: 'native-uuid-a', ref: 'ref-alpha-001' });
    s.upsertNativeSession({ nativeId: 'native-uuid-b', ref: 'ref-beta-002' });
    s.upsertNativeSession({ nativeId: 'native-uuid-c', ref: 'ref-archived-003' });
    s.markNativeSessionArchived('ref-archived-003');
    const mine = requestApproval(s, {
      taskId: null,
      action: 'mine',
      epoch: 1,
      runId: 'run-mine',
      ttlMs: 60_000,
    });
    const other = requestApproval(s, {
      taskId: null,
      action: 'other',
      epoch: 1,
      runId: 'run-other',
      ttlMs: 60_000,
    });
    const archived = requestApproval(s, {
      taskId: null,
      action: 'archived',
      epoch: 1,
      runId: 'run-archived',
      ttlMs: 60_000,
    });
    const unbound = requestApproval(s, {
      taskId: null,
      action: 'unbound',
      epoch: 1,
      runId: 'run-unbound',
      ttlMs: 60_000,
    });
    enqueueCommand(s, {
      id: 'cmd-mine',
      runId: 'run-mine',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-uuid-a', taskId: 'task-a' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    enqueueCommand(s, {
      id: 'cmd-other',
      runId: 'run-other',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-uuid-b', taskId: 'task-b' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    enqueueCommand(s, {
      id: 'cmd-archived',
      runId: 'run-archived',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-uuid-c', taskId: 'task-c' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    // Store method takes the native id directly.
    expect(s.listPendingApprovalsForSession('native-uuid-a').map((a) => a.id)).toEqual([mine.id]);
    expect(s.listPendingApprovalsForSession('native-uuid-b').map((a) => a.id)).toEqual([other.id]);
    // The opaque ref itself matches nothing at the store level.
    expect(s.listPendingApprovalsForSession('ref-alpha-001')).toEqual([]);
    // Unfiltered list still shows all four (counts/diagnostics).
    expect(
      s
        .listPendingApprovals()
        .map((a) => a.id)
        .sort(),
    ).toEqual([mine.id, other.id, archived.id, unbound.id].sort());
    const app = await createApiServer({
      store: s,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
    });
    try {
      // HTTP layer resolves the ref: only the bound approval shows.
      const scoped = await app.inject({
        method: 'GET',
        url: '/v1/approvals?status=pending&session=ref-alpha-001',
      });
      expect(scoped.statusCode).toBe(200);
      expect((scoped.json() as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
        mine.id,
      ]);
      const otherScoped = await app.inject({
        method: 'GET',
        url: '/v1/approvals?status=pending&session=ref-beta-002',
      });
      expect((otherScoped.json() as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
        other.id,
      ]);
      // Unknown and archived refs match nothing, never the global list.
      const unknown = await app.inject({
        method: 'GET',
        url: '/v1/approvals?status=pending&session=ref-does-not-exist',
      });
      expect((unknown.json() as { items: unknown[] }).items).toEqual([]);
      const archivedScoped = await app.inject({
        method: 'GET',
        url: '/v1/approvals?status=pending&session=ref-archived-003',
      });
      expect((archivedScoped.json() as { items: unknown[] }).items).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('expired pending approvals are not counted, listed, or decidable', async () => {
    const s = freshStore();
    const expired = requestApproval(s, {
      taskId: null,
      action: 'stale',
      epoch: 1,
      runId: 'run-1',
      ttlMs: -1,
    });
    const live = requestApproval(s, {
      taskId: null,
      action: 'live',
      epoch: 1,
      runId: 'run-1',
      ttlMs: 60_000,
    });
    expect(s.countPendingApprovals()).toBe(1);
    expect(s.listPendingApprovals().map((a) => a.id)).toEqual([live.id]);
    expect(s.getApproval(expired.id)?.status).toBe('expired');
    expect(s.decideApproval(expired.id, 'approved', 'owner')).toBe(false);
    const app = await createApiServer({
      store: s,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${expired.id}/decide`,
        payload: { decision: 'approved' },
      });
      expect(res.statusCode).toBe(410);
      const pending = await app.inject({ method: 'GET', url: '/v1/approvals?status=pending' });
      expect(pending.statusCode).toBe(200);
      const items = (pending.json() as { items: { id: string }[] }).items;
      expect(items.map((i) => i.id)).toEqual([live.id]);
    } finally {
      await app.close();
    }
  });

  it('decide route approves pending grants and rejects non-pending', async () => {
    const s = freshStore();
    const grant = requestApproval(s, {
      taskId: null,
      action: 'run',
      epoch: 1,
      runId: 'run-1',
      ttlMs: 60_000,
    });
    const app = await createApiServer({
      store: s,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
    });
    try {
      const ok = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${grant.id}/decide`,
        payload: { decision: 'approved' },
      });
      expect(ok.statusCode).toBe(200);
      const again = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${grant.id}/decide`,
        payload: { decision: 'approved' },
      });
      expect(again.statusCode).toBe(404);
      const bad = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${grant.id}/decide`,
        payload: { decision: 'maybe' },
      });
      expect(bad.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
