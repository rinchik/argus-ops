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
import { NativeEngine } from '../src/pi/native-engine.js';
import { FakeRelayWorker } from './fixtures/fake-relay-worker.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function freshStore(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-native-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('NativeEngine synthetic bridge (03.6)', () => {
  it('refuses construction outside explicit synthetic mode', () => {
    const s = freshStore();
    expect(
      () => new NativeEngine({ store: s, synthetic: false, runnerConnected: () => true }),
    ).toThrow(/synthetic mode or an ownership gate/);
  });

  it('rejects dispatch cleanly when the runner is disconnected', async () => {
    const s = freshStore();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => false });
    await expect(engine.prompt('hello')).rejects.toThrow(/runner is disconnected/);
  });

  it('runs one accepted prompt to settlement with exactly one fake start', async () => {
    const s = freshStore();
    const fake = new FakeRelayWorker(s);
    fake.start();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    const seen: string[] = [];
    engine.on('event', (event) => seen.push(event.type));
    try {
      const accepted = await engine.prompt('hello synthetic');
      expect(accepted.disposition).toBe('queued');
      await expect(engine.waitForSettled(5_000)).resolves.toEqual({ aborted: false });
    } finally {
      fake.stop();
    }
    expect(fake.starts).toBe(1);
    expect(seen).toContain('agent_settled');
  });

  it('fails fast when the bridge command is rejected instead of stalling', async () => {
    const s = freshStore();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    await engine.prompt('doomed turn');
    const rows = (
      s as unknown as {
        db: { prepare: (sql: string) => { all: () => { id: string }[] } };
      }
    ).db
      .prepare(
        "SELECT id FROM bridge_commands WHERE op = 'submit' ORDER BY created_at DESC LIMIT 1",
      )
      .all();
    expect(rows.length).toBe(1);
    // Reject as the relay would on a worker 502, reason preserved.
    const started = Date.now();
    s.rejectBridgeCommand(rows[0]!.id, 'fake-worker', 'requested session not found');
    await expect(engine.waitForSettled(5_000)).rejects.toThrow(/requested session not found/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('abort settles as aborted', async () => {
    const s = freshStore();
    const fake = new FakeRelayWorker(s);
    fake.start();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    try {
      await engine.prompt('please stop');
      await engine.abort();
      await expect(engine.waitForSettled(5_000)).resolves.toEqual({ aborted: true });
    } finally {
      fake.stop();
    }
  });

  it('exposes runner status via /v1/runner/status', async () => {
    const s = freshStore();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    const app = await createApiServer({
      store: s,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
      runnerStatus: () => engine.getRunnerStatus(),
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/v1/runner/status' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ connected: true, synthetic: true });
    } finally {
      await app.close();
    }
  });
});
