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

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function startApi() {
  dir = mkdtempSync(join(tmpdir(), 'argus-ssh-diag-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    token: 'secret',
    serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
    startedAtMs: Date.now(),
    sshDiagnostics: { enabled: true, currentEpoch: () => store.getProfileOwnership().epoch },
  });
}

describe('SSH diagnostics approval pipeline (09.0b)', () => {
  it('creates a pending approval, enqueues only on approval, and reports the ack output', async () => {
    const app = await startApi();
    try {
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/ssh/diagnostics',
        headers: { authorization: 'Bearer secret' },
        payload: { alias: 'synthetic-1', probe: 'rm -rf /' },
      });
      expect(bad.statusCode).toBe(400);

      const created = await app.inject({
        method: 'POST',
        url: '/v1/ssh/diagnostics',
        headers: { authorization: 'Bearer secret' },
        payload: { alias: 'synthetic-1', probe: 'health' },
      });
      expect(created.statusCode).toBe(202);
      const { approvalId, runId } = created.json() as { approvalId: string; runId: string };
      expect(store.getBridgeCommandResponse(runId)).toBeNull();

      const denied = await app.inject({
        method: 'POST',
        url: `/v1/ssh/diagnostics/${runId}`,
        headers: { authorization: 'Bearer secret' },
      });
      expect(denied.statusCode).toBe(404);

      const decision = await app.inject({
        method: 'POST',
        url: `/v1/approvals/${approvalId}/decide`,
        headers: { authorization: 'Bearer secret' },
        payload: { decision: 'approved', decidedBy: 'owner' },
      });
      expect(decision.statusCode).toBe(200);
      // A bridge command with the typed ssh_probe payload was enqueued.
      const commands = store.listBridgeCommandsForRun(runId);
      expect(commands).toHaveLength(1);
      expect(commands[0]?.op).toBe('ssh_probe');
      expect(JSON.parse(commands[0]!.payload_json)).toMatchObject({
        alias: 'synthetic-1',
        probe: 'health',
        epoch: store.getProfileOwnership().epoch,
      });

      const before = await app.inject({
        method: 'GET',
        url: `/v1/ssh/diagnostics/${runId}`,
        headers: { authorization: 'Bearer secret' },
      });
      expect(before.json()).toMatchObject({ status: 'approved', output: null });

      // Simulate the relay claim/ack/complete storing the
      // worker response (same path the bridge listener uses).
      const claimed = store.claimNextBridgeCommand('worker-1');
      expect(claimed?.id).toBe(commands[0]?.id);
      expect(store.ackBridgeCommand(commands[0]!.id, 'worker-1')).toBe(true);
      expect(
        store.completeBridgeCommand(
          commands[0]!.id,
          'worker-1',
          'test-digest',
          JSON.stringify({ op: 'ssh_probe', output: 'synthetic-healthy\n' }),
        ),
      ).toBe(true);

      const after = await app.inject({
        method: 'GET',
        url: `/v1/ssh/diagnostics/${runId}`,
        headers: { authorization: 'Bearer secret' },
      });
      expect(after.json()).toMatchObject({ output: 'synthetic-healthy\n' });
    } finally {
      await app.close();
    }
  });

  it('stays disabled when not configured', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ssh-diag-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      token: 'secret',
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/ssh/diagnostics',
        headers: { authorization: 'Bearer secret' },
        payload: { alias: 'synthetic-1', probe: 'health' },
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});
