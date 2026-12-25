import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { NativeEngine } from '../src/pi/native-engine.js';
import { FakeRelayWorker } from './fixtures/fake-relay-worker.js';

let dir: string;
let store: Store;
let fake: FakeRelayWorker | undefined;

afterEach(() => {
  fake?.stop();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function freshStore(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-recovery-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('runner recovery (04.7)', () => {
  it('a newer prompt supersedes an older waitForSettled', async () => {
    const s = freshStore();
    fake = new FakeRelayWorker(s);
    fake.start();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    await engine.prompt('first');
    const stale = engine.waitForSettled(5_000);
    await engine.prompt('second');
    await expect(stale).rejects.toThrow(/superseded/);
    await expect(engine.waitForSettled(5_000)).resolves.toEqual({ aborted: false });
  });

  it('abort enqueues abort and clear_queue for the active run', async () => {
    const s = freshStore();
    fake = new FakeRelayWorker(s);
    fake.start();
    const engine = new NativeEngine({ store: s, synthetic: true, runnerConnected: () => true });
    await engine.prompt('stop me');
    await engine.abort();
    await expect(engine.waitForSettled(5_000)).resolves.toEqual({ aborted: true });
    expect(s.countBridgeCommandsByOp('clear_queue')).toBe(1);
  });
});
