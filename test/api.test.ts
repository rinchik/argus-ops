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
import { createApiServer, isLocalAddress, type ServiceStatus } from '../src/api/server.js';
import {
  IngestService,
  type RecordMessageInput,
  type TaskOperations,
} from '../src/ingest/service.js';

let dir: string;
let store: Store;
let app: FastifyInstance;

afterEach(async () => {
  await app?.close();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

interface Harness {
  store: Store;
  app: FastifyInstance;
  serviceStatus: { current: ServiceStatus };
}

async function makeHarness(opts: { token?: string } = {}): Promise<Harness> {
  dir = mkdtempSync(join(tmpdir(), 'argus-api-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const metrics = new MetricsRegistry();
  const serviceStatus = {
    current: { database: 'ok' as const, pi: 'running' as const, discord: 'disabled' as const },
  };
  const instance = await createApiServer({
    store,
    metrics,
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    token: opts.token,
    serviceStatus: () => serviceStatus.current,
    startedAtMs: Date.now() - 5_000,
  });
  app = instance;
  return { store, app: instance, serviceStatus };
}

describe('api: local (no-auth) address guard', () => {
  it('treats loopback and the Docker Desktop host gateway as local', () => {
    expect(isLocalAddress('127.0.0.1', [])).toBe(true);
    expect(isLocalAddress('::1', [])).toBe(true);
    expect(isLocalAddress('::ffff:127.0.0.1', [])).toBe(true);
    expect(isLocalAddress('192.168.65.1', ['192.168.65.1', 'fdc4::254'])).toBe(true);
    expect(isLocalAddress('::ffff:192.168.65.1', ['192.168.65.1'])).toBe(true);
    expect(isLocalAddress('203.0.113.9', ['192.168.65.1'])).toBe(false);
  });
});

describe('api: health and service status', () => {
  it('reports health without authentication', async () => {
    const h = await makeHarness({ token: 'secret' });
    const res = await h.app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; uptime_seconds: number };
    expect(body.status).toBe('ok');
    expect(body.uptime_seconds).toBeGreaterThanOrEqual(4);
  });

  it('shows individual service states without blocking the overview', async () => {
    const h = await makeHarness();
    h.serviceStatus.current = { database: 'ok', pi: 'stopped', discord: 'error' };
    const res = await h.app.inject({ method: 'GET', url: '/v1/overview' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { checks: ServiceStatus }).checks).toEqual(h.serviceStatus.current);
  });
});

describe('api: token authentication', () => {
  it('rejects requests without a token when one is configured', async () => {
    const h = await makeHarness({ token: 'secret' });
    const res = await h.app.inject({ method: 'GET', url: '/v1/tasks' });
    expect(res.statusCode).toBe(401);
    expect((res.json() as { error: { code: string } }).error.code).toBe('unauthorized');
  });

  it('accepts the configured bearer token', async () => {
    const h = await makeHarness({ token: 'secret' });
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/tasks',
      headers: { authorization: 'Bearer secret' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a wrong token', async () => {
    const h = await makeHarness({ token: 'secret' });
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/tasks',
      headers: { authorization: 'Bearer wrong' },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('api: tasks', () => {
  it('lists, filters, and paginates tasks', async () => {
    const h = await makeHarness();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    for (let i = 0; i < 3; i++) {
      const task = h.store.createTask({
        conversationId: conversation.id,
        source: 'discord',
        prompt: `p${i}`,
      });
      if (i === 0) h.store.transitionTask(task.id, 'running');
      if (i === 1) {
        h.store.transitionTask(task.id, 'running');
        h.store.transitionTask(task.id, 'completed', { result: 'ok' });
      }
    }
    const all = await h.app.inject({ method: 'GET', url: '/v1/tasks' });
    expect(all.statusCode).toBe(200);
    const allBody = all.json() as { items: unknown[]; total: number };
    expect(allBody.total).toBe(3);

    const running = await h.app.inject({ method: 'GET', url: '/v1/tasks?status=running' });
    expect((running.json() as { total: number }).total).toBe(1);

    const page = await h.app.inject({ method: 'GET', url: '/v1/tasks?limit=2&offset=1' });
    const pageBody = page.json() as { items: unknown[]; limit: number; offset: number };
    expect(pageBody.items).toHaveLength(2);
    expect(pageBody.offset).toBe(1);

    const invalid = await h.app.inject({ method: 'GET', url: '/v1/tasks?status=bogus' });
    expect(invalid.statusCode).toBe(400);
  });

  it('returns task details with executions and history, or 404', async () => {
    const h = await makeHarness();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const task = h.store.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'p',
    });
    h.store.transitionTask(task.id, 'running');
    h.store.createExecution(task.id, { piSessionId: 's1', model: 'm' });

    const res = await h.app.inject({ method: 'GET', url: `/v1/tasks/${task.id}` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      task: { id: string };
      executions: unknown[];
      status_history: unknown[];
    };
    expect(body.task.id).toBe(task.id);
    expect(body.executions).toHaveLength(1);
    expect(body.status_history).toHaveLength(2);

    const missing = await h.app.inject({
      method: 'GET',
      url: '/v1/tasks/00000000-0000-4000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);
  });

  it('serves execution event history with pagination', async () => {
    const h = await makeHarness();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const task = h.store.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'p',
    });
    const execution = h.store.createExecution(task.id, { piSessionId: 's1', model: null });
    h.store.appendExecutionEvent(execution.id, 'agent_start', {});
    h.store.appendExecutionEvent(execution.id, 'agent_settled', { aborted: false });

    const res = await h.app.inject({ method: 'GET', url: `/v1/tasks/${task.id}/events` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { execution_id: string; items: { seq: number }[]; total: number };
    expect(body.execution_id).toBe(execution.id);
    expect(body.total).toBe(2);

    const filtered = await h.app.inject({
      method: 'GET',
      url: `/v1/tasks/${task.id}/events?afterSeq=1`,
    });
    expect((filtered.json() as { items: unknown[] }).items).toHaveLength(1);

    const bad = await h.app.inject({ method: 'GET', url: '/v1/tasks/not-a-uuid/events' });
    expect(bad.statusCode).toBe(400);
  });
});

describe('api: conversations and messages', () => {
  it('lists conversations and message history with search', async () => {
    const h = await makeHarness();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: 'g1',
    });
    h.store.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: 'check nginx',
    });
    h.store.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'assistant',
      content: 'nginx healthy',
    });

    const list = await h.app.inject({ method: 'GET', url: '/v1/conversations' });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { total: number }).total).toBe(1);

    const messages = await h.app.inject({
      method: 'GET',
      url: `/v1/conversations/${conversation.id}/messages`,
    });
    expect((messages.json() as { total: number }).total).toBe(2);

    const search = await h.app.inject({
      method: 'GET',
      url: `/v1/conversations/${conversation.id}/messages?q=nginx`,
    });
    expect((search.json() as { total: number }).total).toBe(2);

    const missing = await h.app.inject({
      method: 'GET',
      url: '/v1/conversations/00000000-0000-4000-8000-000000000000/messages',
    });
    expect(missing.statusCode).toBe(404);
  });

  it('rejects invalid pagination with 400 (not a 200 error body)', async () => {
    const h = await makeHarness();
    for (const url of [
      '/v1/conversations?limit=0',
      '/v1/conversations?limit=201',
      '/v1/conversations?offset=-1',
    ]) {
      const res = await h.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { error: { code: string } }).error.code).toBe('invalid_query');
    }
  });
});

describe('api: web-chat write endpoints', () => {
  const TASK_ID = '22222222-2222-4222-8222-222222222222';
  const CONV_ID = '11111111-1111-4111-8111-111111111111';

  async function makeWriteHarness() {
    const h = await makeHarness();
    const recorded: RecordMessageInput[] = [];
    const taskOps: TaskOperations = {
      submit: async (input) => ({
        task: {
          id: TASK_ID,
          conversation_id: input.conversationId,
          source: input.source,
          status: 'queued',
          prompt: input.prompt,
          result: null,
          error: null,
          pi_session_id: null,
          model: null,
          follow_up_count: 0,
          created_at: '2026-12-21T10:00:00.000Z',
          started_at: null,
          finished_at: null,
          duration_ms: null,
          input_tokens: null,
          output_tokens: null,
          cache_read_tokens: null,
          thinking_level: null,
          cache_write_tokens: null,
        },
        rejection: null,
      }),
      continueTask: async () => ({ task: null, rejection: 'original task still active' }),
      cancel: async () => ({ ok: false, reason: 'task already completed' }),
      getTask: () => ({
        id: TASK_ID,
        conversation_id: CONV_ID,
        source: 'web',
        status: 'completed',
        prompt: 'p',
        result: null,
        error: null,
        pi_session_id: null,
        model: null,
        follow_up_count: 0,
        created_at: '2026-12-21T10:00:00.000Z',
        started_at: null,
        finished_at: null,
        duration_ms: null,
        input_tokens: null,
        output_tokens: null,
        cache_read_tokens: null,
        thinking_level: null,
        cache_write_tokens: null,
      }),
      getConversation: () => null,
      listTasksForConversation: () => ({ items: [], total: 0, limit: 10, offset: 0 }),
      createConversation: () => ({ id: CONV_ID }),
      findConversation: () => null,
      recordMessage: (input) => {
        recorded.push(input);
      },
    };
    const instance = await createApiServer({
      store: h.store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => h.serviceStatus.current,
      startedAtMs: Date.now(),
      ingest: new IngestService(
        taskOps,
        createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      ),
      taskOps,
    });
    app = instance;
    return { ...h, app: instance, recorded };
  }

  it('returns 503 when write endpoints are not configured', async () => {
    const h = await makeHarness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: 'hi' },
    });
    expect(res.statusCode).toBe(503);
  });

  it('submits a task via ingest with source web', async () => {
    const h = await makeWriteHarness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: 'is cam up?' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { task: { id: string; source: string }; conversation_id: string };
    expect(body.task.id).toBe(TASK_ID);
    expect(body.task.source).toBe('web');
    expect(body.conversation_id).toBe(CONV_ID);
  });

  it('rejects empty prompts with 400', async () => {
    const h = await makeWriteHarness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: '  ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('records !status replies as outbound messages', async () => {
    const h = await makeWriteHarness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: '!status' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ reply: 'No tasks yet for this conversation.' });
    expect(h.recorded).toContainEqual(
      expect.objectContaining({ kind: 'command', direction: 'outbound' }),
    );
  });

  it('continue rejection is 422; cancel of a terminal task is 409', async () => {
    const h = await makeWriteHarness();
    const cont = await h.app.inject({
      method: 'POST',
      url: `/v1/tasks/${TASK_ID}/continue`,
      payload: { prompt: 'more' },
    });
    expect(cont.statusCode).toBe(422);
    const cancel = await h.app.inject({
      method: 'POST',
      url: `/v1/tasks/${TASK_ID}/cancel`,
      payload: {},
    });
    expect(cancel.statusCode).toBe(409);
  });
});

describe('api: metrics and errors', () => {
  it('exposes prometheus text', async () => {
    const h = await makeHarness();
    const res = await h.app.inject({ method: 'GET', url: '/v1/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body).toContain('# TYPE argus_uptime_seconds gauge');
  });

  it('returns consistent 404 bodies for unknown routes', async () => {
    const h = await makeHarness();
    const res = await h.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect((res.json() as { error: { code: string } }).error.code).toBe('not_found');
  });
});
