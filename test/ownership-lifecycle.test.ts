import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createApiServer } from '../src/api/server.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { FileFence } from '../src/sessions/fence.js';
import { ProfileOwnership } from '../src/sessions/profile-ownership.js';
import { FakeRelayWorker } from './fixtures/fake-relay-worker.js';

describe('ownership release lifecycle (04.9e2)', () => {
  let dir: string;
  let store: Store | undefined;
  let app: Awaited<ReturnType<typeof createApiServer>> | undefined;
  let relay: FakeRelayWorker | undefined;

  afterEach(async () => {
    relay?.stop();
    await app?.close();
    store?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function setup(shutdownTimeoutMs = 5_000) {
    dir = mkdtempSync(join(tmpdir(), 'argus-lifecycle-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    const fence = new FileFence(join(dir, 'fence'));
    const ownership = new ProfileOwnership(store, fence, join(dir, 'fence', 'journal.json'));
    ownership.acquire('browser', 'test-nonce-1234');
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      profileOwnership: {
        fence,
        liveEnabled: true,
        journalFile: join(dir, 'fence', 'journal.json'),
        ownership,
        shutdownTimeoutMs,
      },
    });
    return ownership;
  }

  it('records relay heartbeats and reports last-seen liveness', () => {
    setup();
    expect(store!.lastBridgeHeartbeat()).toBeNull();
    store!.recordBridgeHeartbeat('worker-1', 1);
    expect(store!.lastBridgeHeartbeat()).toMatchObject({ workerId: 'worker-1', epoch: 1 });
  });

  it('release waits for a worker shutdown acknowledgment, then frees the fence', async () => {
    const ownership = await setup();
    relay = new FakeRelayWorker(store!);
    relay.start();
    const res = await app!.inject({
      method: 'POST',
      url: '/v1/pi-profile/release',
    });
    expect(res.statusCode).toBe(200);
    expect(ownership.state().state).toBe('released');
    expect(ownership.canDispatch()).toBe(false);
  });

  it('release without a worker acknowledgment marks ownership uncertain', async () => {
    const ownership = await setup(300);
    const res = await app!.inject({
      method: 'POST',
      url: '/v1/pi-profile/release',
    });
    expect(res.statusCode).toBe(409);
    expect(ownership.state().state).toBe('uncertain');
  });
});
