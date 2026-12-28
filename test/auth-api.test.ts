import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';
import { hashPassword } from '../src/api/auth/password.js';

const SECRET = 'test-session-secret-0123456789abcdef';

let dir: string;
let store: Store;
let app: FastifyInstance;

afterEach(async () => {
  await app?.close();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function makeV2App(): Promise<FastifyInstance> {
  dir = mkdtempSync(join(tmpdir(), 'argus-auth-api-'));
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
    auth: { sessionSecret: SECRET, idleTtlMs: 1_800_000, absoluteTtlMs: 43_200_000 },
  });
  return app;
}

function sessionCookie(res: { headers: Record<string, unknown> }): string {
  const setCookie = res.headers['set-cookie'] as string | string[] | undefined;
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first?.split(';')[0] ?? '';
}

describe('v2 auth API (02.2)', () => {
  it('reports unauthenticated status without a session', async () => {
    const a = await makeV2App();
    const res = await a.inject({ method: 'GET', url: '/v1/auth/status' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ mode: 'v2', authenticated: false });
  });

  it('rejects protected reads without a session', async () => {
    const a = await makeV2App();
    expect((await a.inject({ method: 'GET', url: '/v1/tasks' })).statusCode).toBe(401);
  });

  it('rejects a wrong password and a cross-origin login', async () => {
    const a = await makeV2App();
    const bad = await a.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { password: 'nope' },
    });
    expect(bad.statusCode).toBe(401);
    const cross = await a.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin: 'https://evil.example' },
      payload: { password: 'owner-password-1' },
    });
    expect(cross.statusCode).toBe(403);
  });

  it('rate-limits repeated failed logins', async () => {
    const a = await makeV2App();
    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      lastStatus = (
        await a.inject({ method: 'POST', url: '/v1/auth/login', payload: { password: 'bad' } })
      ).statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  it('invalidates existing sessions after revocation', async () => {
    const a = await makeV2App();
    const login = await a.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { password: 'owner-password-1' },
    });
    const cookie = sessionCookie(login);
    expect(
      (await a.inject({ method: 'GET', url: '/v1/tasks', headers: { cookie } })).statusCode,
    ).toBe(200);
    expect(store.revokeAllBrowserSessions()).toBe(1);
    expect(
      (await a.inject({ method: 'GET', url: '/v1/tasks', headers: { cookie } })).statusCode,
    ).toBe(401);
  });

  it('emits no CORS headers for cross-origin requests', async () => {
    const a = await makeV2App();
    const res = await a.inject({
      method: 'OPTIONS',
      url: '/v1/tasks',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('logs in, serves reads, enforces CSRF on mutations, and logs out', async () => {
    const a = await makeV2App();
    const login = await a.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { password: 'owner-password-1' },
    });
    expect(login.statusCode).toBe(200);
    const { csrfToken } = login.json() as { csrfToken: string };
    const cookie = sessionCookie(login);
    expect(cookie).toMatch(/^argus_session=/);

    const status = await a.inject({
      method: 'GET',
      url: '/v1/auth/status',
      headers: { cookie },
    });
    expect(status.json()).toMatchObject({ authenticated: true });

    expect(
      (await a.inject({ method: 'GET', url: '/v1/tasks', headers: { cookie } })).statusCode,
    ).toBe(200);

    // Mutation without CSRF is forbidden; with CSRF it reaches the handler.
    const noCsrf = await a.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { cookie },
      payload: { prompt: 'hi' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const withCsrf = await a.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { cookie, 'x-csrf-token': csrfToken },
      payload: { prompt: 'hi' },
    });
    expect(withCsrf.statusCode).not.toBe(403);

    const logout = await a.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { cookie, 'x-csrf-token': csrfToken },
    });
    expect(logout.statusCode).toBe(200);
    expect(
      (await a.inject({ method: 'GET', url: '/v1/tasks', headers: { cookie } })).statusCode,
    ).toBe(401);
  });
});
