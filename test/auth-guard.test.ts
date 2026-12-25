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
  dir = mkdtempSync(join(tmpdir(), 'argus-guard-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  store.setOwnerCredentialHash(hashPassword('owner-password-1'));
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    readiness: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
    startedAtMs: Date.now(),
    token: 'legacy-token-should-not-work-in-v2',
    auth: { sessionSecret: SECRET, idleTtlMs: 1_800_000, absoluteTtlMs: 43_200_000 },
  });
  return app;
}

async function loginCookie(a: FastifyInstance): Promise<{ cookie: string; csrf: string }> {
  const res = await a.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { password: 'owner-password-1' },
  });
  const setCookie = res.headers['set-cookie'] as string | string[] | undefined;
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return {
    cookie: first?.split(';')[0] ?? '',
    csrf: (res.json() as { csrfToken: string }).csrfToken,
  };
}

const READ_ROUTES = [
  '/v1/ready',
  '/v1/tasks',
  '/v1/tasks/some-id',
  '/v1/tasks/some-id/events',
  '/v1/attachments/some-id',
  '/v1/conversations',
  '/v1/conversations/some-id/messages',
  '/v1/overview',
  '/v1/executions',
  '/v1/executions/some-id',
  '/v1/executions/some-id/events',
  '/v1/audit',
  '/v1/approvals',
  '/v1/analytics',
  '/v1/resources',
  '/v1/metrics',
];

describe('02.3 route guard inventory (v2)', () => {
  it('rejects every protected read without a session', async () => {
    const a = await makeV2App();
    for (const url of READ_ROUTES) {
      const res = await a.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it('accepts every protected read with a session (no 401)', async () => {
    const a = await makeV2App();
    const { cookie } = await loginCookie(a);
    for (const url of READ_ROUTES) {
      const res = await a.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode, url).not.toBe(401);
    }
  });

  it('never accepts the legacy bearer token as a v2 fallback', async () => {
    const a = await makeV2App();
    const res = await a.inject({
      method: 'GET',
      url: '/v1/tasks',
      headers: { authorization: 'Bearer legacy-token-should-not-work-in-v2' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('guards mutations behind session + CSRF', async () => {
    const a = await makeV2App();
    const { cookie } = await loginCookie(a);
    for (const [method, url] of [
      ['POST', '/v1/tasks'],
      ['POST', '/v1/attachments'],
      ['POST', '/v1/tasks/x/continue'],
      ['POST', '/v1/tasks/x/cancel'],
    ] as const) {
      expect((await a.inject({ method, url, headers: { cookie }, payload: {} })).statusCode).toBe(
        403,
      );
      expect((await a.inject({ method, url })).statusCode).toBe(401);
    }
  });

  it('guards the SSE stream: 401 without a session, 200 with one', async () => {
    const a = await makeV2App();
    expect((await a.inject({ method: 'GET', url: '/v1/stream' })).statusCode).toBe(401);
    const { cookie } = await loginCookie(a);
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no listening address');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    const res = await fetch(`http://127.0.0.1:${address.port}/v1/stream`, {
      headers: { cookie },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    clearTimeout(timer);
    controller.abort();
  });
});
