import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { enqueueCommand } from '../src/bridge/commands.js';

let dir: string;
let store: Store;
afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('bridge response storage (R.20)', () => {
  it('stores a discovery-sized response above the old 64 KiB cap intact', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-bridge-cap-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    enqueueCommand(store, {
      id: 'cmd-cap-1',
      runId: 'run-cap-1',
      op: 'discover',
      payloadJson: JSON.stringify({ op: 'discover' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    const claimed = store.claimNextBridgeCommand('worker-1');
    expect(claimed?.id).toBe('cmd-cap-1');
    expect(store.ackBridgeCommand('cmd-cap-1', 'worker-1')).toBe(true);
    // ~200 KiB of session rows, like a real profile discovery.
    const body = JSON.stringify({
      sessions: Array.from({ length: 600 }, (_, i) => ({
        id: `01a2c${i}`,
        title: `Session ${i} with a reasonably long first-message title`,
        status: 'idle',
        messageCount: i,
        cwd: '/Volumes/Projects/workspace/argus-ops',
        updatedAt: '2026-12-30T20:00:00.000Z',
      })),
    });
    expect(body.length).toBeGreaterThan(64 * 1024);
    expect(store.completeBridgeCommand('cmd-cap-1', 'worker-1', 'digest', body)).toBe(true);
    const row = store.getBridgeCommand('cmd-cap-1');
    expect(row?.response_body).toBe(body);
    expect(JSON.parse(row!.response_body!).sessions).toHaveLength(600);
  });
});
