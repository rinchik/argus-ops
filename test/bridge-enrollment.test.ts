import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { enrollBridgeIdentitiesFromFile } from '../src/bridge/enrollment.js';

describe('bridge identity enrollment (04.9e)', () => {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function setup() {
    dir = mkdtempSync(join(tmpdir(), 'argus-enroll-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    return store;
  }

  it('enrolls identities from a JSON file and upserts on re-run', () => {
    const s = setup();
    const file = join(dir, 'identities.json');
    writeFileSync(
      file,
      JSON.stringify([
        {
          fingerprint: 'aa'.repeat(32),
          role: 'bridge-client',
          label: 'relay',
          workerId: 'worker-1',
          epoch: 1,
        },
      ]),
    );
    expect(enrollBridgeIdentitiesFromFile(s, file)).toBe(1);
    expect(s.getBridgeIdentity('aa'.repeat(32))?.role).toBe('bridge-client');
    expect(enrollBridgeIdentitiesFromFile(s, file)).toBe(1);
  });

  it('rejects malformed enrollment files', () => {
    const s = setup();
    const file = join(dir, 'bad.json');
    writeFileSync(file, JSON.stringify([{ fingerprint: 'x', role: 'nope', label: 'x' }]));
    expect(() => enrollBridgeIdentitiesFromFile(s, file)).toThrow(/invalid bridge identities file/);
  });
});
