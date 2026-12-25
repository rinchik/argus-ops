import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { claimCommand, enqueueCommand } from '../src/bridge/commands.js';
import { appendEvent, pollEvents } from '../src/bridge/events.js';
import { NativeAnalytics } from '../src/pi/analytics.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function setup(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-load-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('failure and capacity (08.3)', () => {
  it('concurrent duplicate enqueues dedupe by digest', async () => {
    const s = setup();
    const results = Array.from({ length: 8 }, () =>
      enqueueCommand(s, {
        id: 'cmd-dup',
        runId: 'run-1',
        op: 'prompt',
        payloadJson: '{"prompt":"x"}',
        epoch: 1,
        ttlMs: 60_000,
      }),
    );
    expect(results.filter((r) => r === 'created')).toHaveLength(1);
    expect(results.filter((r) => r === 'duplicate')).toHaveLength(7);
  });

  it('only one claimant wins a pending command', () => {
    const s = setup();
    enqueueCommand(s, {
      id: 'cmd-race',
      runId: 'run-1',
      op: 'prompt',
      payloadJson: '{}',
      epoch: 1,
      ttlMs: 60_000,
    });
    const first = claimCommand(s, 'worker-a');
    const second = claimCommand(s, 'worker-b');
    expect(first?.id).toBe('cmd-race');
    expect(second).toBeNull();
  });

  it('event polling is bounded and duplicate appends are idempotent', () => {
    const s = setup();
    for (let cursor = 1; cursor <= 5; cursor += 1) {
      appendEvent(s, {
        runId: 'run-1',
        cursor,
        type: 'delta',
        payloadJson: '{"text":"x"}',
        epoch: 1,
      });
    }
    expect(
      appendEvent(s, {
        runId: 'run-1',
        cursor: 3,
        type: 'delta',
        payloadJson: '{"text":"x"}',
        epoch: 1,
      }),
    ).toBe('duplicate');
    const page = pollEvents(s, 'run-1', 0, 2);
    expect(page.events).toHaveLength(2);
    expect(page.nextCursor).toBe(2);
  });

  it('duplicate applies count each sequence once', () => {
    const analytics = new NativeAnalytics();
    const accepted = Array.from({ length: 20 }, (_, i) =>
      analytics.apply({
        workerId: 'w',
        runId: 'r',
        sequence: i % 5,
        epoch: 1,
        type: 'delta',
        messageId: `m-${i % 5}`,
        usage: { input: 1, output: 1 },
      }),
    );
    expect(accepted.filter(Boolean)).toHaveLength(5);
    expect(analytics.totals().input).toBe(5);
  });
});
