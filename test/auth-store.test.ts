import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/api/auth/password.js';
import { generateSessionToken, hashSessionToken } from '../src/api/auth/sessions.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function freshStore(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-auth-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  return new Store(db, fts5);
}

describe('password hashing (02.1)', () => {
  it('round-trips and rejects wrong passwords', () => {
    const hash = hashPassword('correct horse battery staple');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash).not.toContain('correct horse');
    expect(verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(verifyPassword('wrong password', hash)).toBe(false);
  });

  it('rejects malformed stored hashes without throwing', () => {
    expect(verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(verifyPassword('x', 'scrypt$bad$8$1$c2FsdA$aGFzaA')).toBe(false);
  });
});

describe('auth store (02.1)', () => {
  it('stores only the owner credential hash', () => {
    const store = freshStore();
    expect(store.getOwnerCredentialHash()).toBeNull();
    store.setOwnerCredentialHash(hashPassword('owner-secret'));
    const stored = store.getOwnerCredentialHash();
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain('owner-secret');
  });

  it('creates, looks up, touches, and revokes hashed sessions', () => {
    const store = freshStore();
    const token = generateSessionToken();
    store.createBrowserSession({
      id: 'sess-1',
      tokenHash: hashSessionToken(token),
      idleExpiresAt: '2026-12-26T00:00:00.000Z',
      absoluteExpiresAt: '2026-12-26T12:00:00.000Z',
    });
    const found = store.getBrowserSessionByTokenHash(hashSessionToken(token));
    expect(found?.id).toBe('sess-1');
    expect(found?.revoked_at).toBeNull();
    // Raw token is never stored.
    expect(found?.token_hash).not.toBe(token);
    store.touchBrowserSession('sess-1', '2026-12-26T01:00:00.000Z');
    expect(store.getBrowserSessionByTokenHash(hashSessionToken(token))?.idle_expires_at).toBe(
      '2026-12-26T01:00:00.000Z',
    );
    expect(store.revokeBrowserSession('sess-1')).toBe(true);
    expect(store.revokeBrowserSession('sess-1')).toBe(false);
  });

  it('revokes all sessions and records safe audit metadata', () => {
    const store = freshStore();
    store.createBrowserSession({
      id: 'a',
      tokenHash: hashSessionToken(generateSessionToken()),
      idleExpiresAt: '2026-12-26T00:00:00.000Z',
      absoluteExpiresAt: '2026-12-26T12:00:00.000Z',
    });
    store.recordAuthAudit('login_failed', 'reason:bad_password');
    expect(store.revokeAllBrowserSessions()).toBe(1);
    expect(store.revokeAllBrowserSessions()).toBe(0);
  });
});
