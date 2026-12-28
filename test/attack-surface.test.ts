import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiServer } from '../src/api/server.js';
import { hashPassword } from '../src/api/auth/password.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createLogger } from '../src/logging/logger.js';

const SECRET = 'attack-surface-secret-at-least-32-chars!';
let dir: string;
let store: Store;
let app: Awaited<ReturnType<typeof createApiServer>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function makeV2App() {
  dir = mkdtempSync(join(tmpdir(), 'argus-attack-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  store.setOwnerCredentialHash(hashPassword('owner-password-1'));
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
    startedAtMs: Date.now(),
    token: 'legacy-token-should-not-work-in-v2',
    auth: { sessionSecret: SECRET, idleTtlMs: 1_800_000, absoluteTtlMs: 43_200_000 },
  });
  return app;
}

async function loginCookie(a: Awaited<ReturnType<typeof createApiServer>>): Promise<string> {
  const res = await a.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { password: 'owner-password-1' },
  });
  const setCookie = res.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!cookie) throw new Error('no session cookie');
  return cookie.split(';')[0]!;
}

describe('attack surface (08.2)', () => {
  it('rejects unauthenticated reads, legacy bearer, and bad Host headers', async () => {
    const a = await makeV2App();
    expect((await a.inject({ method: 'GET', url: '/v1/tasks' })).statusCode).toBe(401);
    expect(
      (
        await a.inject({
          method: 'GET',
          url: '/v1/tasks',
          headers: { authorization: 'Bearer legacy-token-should-not-work-in-v2' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await a.inject({ method: 'GET', url: '/v1/tasks', headers: { host: 'evil.example.com' } }))
        .statusCode,
    ).toBe(421);
  });

  it('requires CSRF on authenticated mutations and rejects forged file handles', async () => {
    const a = await makeV2App();
    const cookie = await loginCookie(a);
    // Authenticated but no CSRF token: mutation must fail.
    const mutation = await a.inject({
      method: 'POST',
      url: '/v1/native-actions',
      headers: { cookie },
      payload: { action: 'reload-resources' },
    });
    expect(mutation.statusCode).toBe(403);
    // Forged handle through the provider-less file route: no effect.
    const forged = await a.inject({
      method: 'GET',
      url: '/v1/native-files/AAAA.forged',
      headers: { cookie },
    });
    expect(forged.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('denies cross-origin login attempts', async () => {
    const a = await makeV2App();
    const res = await a.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin: 'https://evil.example.com' },
      payload: { password: 'owner-password-1' },
    });
    expect(res.statusCode).toBe(403);
  });
});
