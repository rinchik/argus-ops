import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';
import type { TaskOperations } from '../src/ingest/service.js';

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
  dir = mkdtempSync(join(tmpdir(), 'argus-cancel-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const ops: TaskOperations = {
    submit: () => Promise.resolve({ task: null, rejection: 'not in test' }),
    continueTask: () => Promise.resolve({ task: null, rejection: 'not in test' }),
    cancel: (taskId) => {
      const task = store.getTask(taskId);
      if (!task) return Promise.resolve({ ok: false, reason: 'task not found' });
      if (task.status !== 'queued') {
        return Promise.resolve({ ok: false, reason: `task already ${task.status}` });
      }
      store.transitionTask(taskId, 'cancelled', { reason: 'cancelled while queued' });
      return Promise.resolve({ ok: true, reason: null });
    },
    getTask: (taskId) => store.getTask(taskId),
    getConversation: (id) => ({ id, source: 'web' }),
    listTasksForConversation: () => ({ items: [], total: 0, limit: 10, offset: 0 }),
    createConversation: ({ source, channelId, guildId }) => {
      const row = store.createConversation({ source, channelId, guildId });
      return { id: row.id };
    },
    findConversation: () => null,
    recordMessage: () => undefined,
  };
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running' }),
    startedAtMs: Date.now(),
    taskOps: ops,
  });
  return app;
}

function queuedTask() {
  const conversation = store.createConversation({
    source: 'web',
    channelId: 'native:ns_test',
    guildId: null,
  });
  return store.createTask({ conversationId: conversation.id, source: 'web', prompt: 'stop me' });
}

describe('task cancel body handling', () => {
  it('bodyless POST without a JSON content type cancels a queued task', async () => {
    const a = await makeApp();
    const task = queuedTask();
    const res = await a.inject({ method: 'POST', url: `/v1/tasks/${task.id}/cancel` });
    expect(res.statusCode).toBe(200);
    expect(store.getTask(task.id)?.status).toBe('cancelled');
  });

  it('empty body declared as JSON is a 400, not a 500', async () => {
    const a = await makeApp();
    const task = queuedTask();
    const res = await a.inject({
      method: 'POST',
      url: `/v1/tasks/${task.id}/cancel`,
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: { code: string } }).error.code).toBe('invalid_body');
    expect(store.getTask(task.id)?.status).toBe('queued');
  });

  it('repeated cancel reports not_cancellable (409)', async () => {
    const a = await makeApp();
    const task = queuedTask();
    await a.inject({ method: 'POST', url: `/v1/tasks/${task.id}/cancel` });
    const res = await a.inject({ method: 'POST', url: `/v1/tasks/${task.id}/cancel` });
    expect(res.statusCode).toBe(409);
  });
});
