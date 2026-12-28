import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { ProfileOwnership, type OwnershipFence } from '../src/sessions/profile-ownership.js';
import { FileFence } from '../src/sessions/fence.js';

/** In-memory fake fence for state-transition tests only (04.8). */
class FakeFence implements OwnershipFence {
  private held: { owner: 'browser' | 'cli'; nonce: string } | null = null;
  failNextAcquire = false;
  failNextRelease = false;

  acquire(owner: 'browser' | 'cli', nonce: string): boolean {
    if (this.failNextAcquire || this.held) return false;
    this.held = { owner, nonce };
    return true;
  }

  release(owner: 'browser' | 'cli', nonce: string): boolean {
    if (this.failNextRelease || this.held?.owner !== owner || this.held?.nonce !== nonce)
      return false;
    this.held = null;
    return true;
  }

  current() {
    return this.held;
  }
}

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function setup(): { ownership: ProfileOwnership; fence: FakeFence } {
  dir = mkdtempSync(join(tmpdir(), 'argus-ownership-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const fence = new FakeFence();
  return { ownership: new ProfileOwnership(store, fence), fence };
}

describe('profile ownership (04.8)', () => {
  it('starts released and acquires browser ownership with a monotonic epoch', () => {
    const { ownership } = setup();
    expect(ownership.state().state).toBe('released');
    expect(ownership.acquire('browser', 'nonce-12345')).toEqual({ epoch: 1 });
    expect(ownership.canDispatch()).toBe(true);
  });

  it('rejects overlap while owned', () => {
    const { ownership } = setup();
    ownership.acquire('browser', 'nonce-12345');
    expect(() => ownership.acquire('cli', 'nonce-99999')).toThrow(/acquire requires released/);
    expect(ownership.canDispatch()).toBe(true);
  });

  it('rejects work while CLI owns the profile', () => {
    const { ownership } = setup();
    ownership.acquire('cli', 'nonce-12345');
    expect(ownership.canDispatch()).toBe(false);
  });

  it('allows a normal browser acquire after an independently held CLI fence is released', () => {
    const { ownership, fence } = setup();
    expect(fence.acquire('cli', 'host-cli-nonce')).toBe(true);
    expect(() => ownership.acquire('browser', 'browser-nonce')).toThrow(/in use by the CLI/);
    expect(ownership.state().state).toBe('released');
    expect(ownership.canDispatch()).toBe(false);
    expect(fence.release('cli', 'host-cli-nonce')).toBe(true);
    expect(ownership.acquire('browser', 'browser-nonce')).toEqual({ epoch: 1 });
  });

  it('fence failure marks ownership uncertain and blocks dispatch', () => {
    const { ownership, fence } = setup();
    fence.failNextAcquire = true;
    expect(() => ownership.acquire('browser', 'nonce-12345')).toThrow(/fence/);
    expect(ownership.state().state).toBe('uncertain');
    expect(ownership.canDispatch()).toBe(false);
    expect(() => ownership.release()).toThrow(/uncertain/);
  });

  it('release returns to released and allows reacquire', () => {
    const { ownership } = setup();
    ownership.acquire('browser', 'nonce-12345');
    ownership.release();
    expect(ownership.state().state).toBe('released');
    expect(ownership.acquire('cli', 'nonce-99999')).toEqual({ epoch: 3 });
  });

  it('mirrors durable journal file for the worker (04.9b2)', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ownership-journal-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    const localStore = new Store(db, fts5);
    const fenceDir = join(dir, 'fence');
    const journalFile = join(fenceDir, 'journal.json');
    const ownership = new ProfileOwnership(localStore, new FileFence(fenceDir), journalFile);
    ownership.acquire('browser', 'nonce-journal-1');
    const written = JSON.parse(readFileSync(journalFile, 'utf8')) as {
      state: string;
      epoch: number;
      nonceHash: string;
    };
    expect(written.state).toBe('browser');
    expect(written.epoch).toBe(1);
    expect(written.nonceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ownership.canDispatch()).toBe(true);
    localStore.close();
  });

  it('interrupted release stays uncertain', () => {
    const { ownership, fence } = setup();
    ownership.acquire('browser', 'nonce-12345');
    fence.failNextRelease = true;
    expect(() => ownership.release()).toThrow(/fence release failed/);
    expect(ownership.state().state).toBe('uncertain');
  });
});
