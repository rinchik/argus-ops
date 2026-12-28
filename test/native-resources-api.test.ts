import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiServer } from '../src/api/server.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createLogger } from '../src/logging/logger.js';

let dir: string;
let store: Store;
let app: Awaited<ReturnType<typeof createApiServer>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function makeApp() {
  dir = mkdtempSync(join(tmpdir(), 'argus-resources-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
    startedAtMs: Date.now(),
    allowedModels: ['local-model-1'],
    allowedEndpoints: ['http://127.0.0.1:11434'],
    skills: [{ name: 'synthetic-skill', description: 'test fixture' }],
  });
  return app;
}

describe('native resources API (05.4)', () => {
  it('lists only allowlisted local models, thinking levels, and safe commands', async () => {
    const a = await makeApp();
    const models = await a.inject({ method: 'GET', url: '/v1/native-resources/models' });
    expect(models.json()).toMatchObject({
      models: [{ id: 'local-model-1' }],
      thinkingLevels: expect.any(Array),
    });
    const commands = await a.inject({ method: 'GET', url: '/v1/native-resources/commands' });
    expect(commands.json().commands).toContain('get_state');
    expect(commands.json().commands).not.toContain('install');
  });

  it('denies cloud model choices and unloaded skills', async () => {
    const a = await makeApp();
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/v1/native-resources/model',
          payload: { model: 'cloud-gpt' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/v1/native-resources/operations',
          payload: { op: 'skill', nativeSessionRef: 'ns_x', skill: 'unknown-skill' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/v1/native-resources/operations',
          payload: { op: 'command', nativeSessionRef: 'ns_x', command: 'get_state' },
        })
      ).statusCode,
    ).toBe(202);
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/v1/native-resources/operations',
          payload: { op: 'steer', nativeSessionRef: 'ns_x', prompt: 'adjust course' },
        })
      ).statusCode,
    ).toBe(202);
  });

  it('prefers the worker model list and falls back when unreachable (09.1a3)', async () => {
    const { default: Fastify } = await import('fastify');
    const { registerNativeResourceRoutes } = await import('../src/api/routes/native-resources.js');
    const workerApp = Fastify();
    registerNativeResourceRoutes(workerApp, {
      allowedModels: ['controller-mirror'],
      allowedEndpoints: [],
      skills: [],
      modelProvider: () => Promise.resolve(['worker-model-1']),
    });
    const res = await workerApp.inject({ method: 'GET', url: '/v1/native-resources/models' });
    expect(res.json()).toMatchObject({ models: [{ id: 'worker-model-1' }] });
    await workerApp.close();

    const fallbackApp = Fastify();
    registerNativeResourceRoutes(fallbackApp, {
      allowedModels: ['controller-mirror'],
      allowedEndpoints: [],
      skills: [],
      modelProvider: () => Promise.reject(new Error('worker unreachable')),
    });
    const fallback = await fallbackApp.inject({
      method: 'GET',
      url: '/v1/native-resources/models',
    });
    expect(fallback.json()).toMatchObject({ models: [{ id: 'controller-mirror' }] });
    await fallbackApp.close();
  });
});
