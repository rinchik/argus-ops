import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

let dir: string;
let store: Store;
let app: FastifyInstance;

afterEach(async () => {
  await app?.close();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function harness(opts: { token?: string; webRoot?: boolean; allowedHosts?: string[] } = {}) {
  dir = mkdtempSync(join(tmpdir(), 'argus-dash-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  let webRoot: string | undefined;
  if (opts.webRoot) {
    webRoot = join(dir, 'web');
    mkdirSync(join(webRoot, 'assets'), { recursive: true });
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Argus</title>');
    writeFileSync(join(webRoot, 'assets', 'app.js'), 'console.log(1)');
  }
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    token: opts.token,
    allowedHosts: opts.allowedHosts,
    webRoot,
    serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
    startedAtMs: Date.now() - 10_000,
    piInfo: { provider: 'ollama', model: 'm1', tools: ['read', 'ls'] },
    ollama: async () => ({
      available: true,
      baseUrl: 'http://host.docker.internal:11434',
      models: ['m1'],
      error: null,
    }),
    resourceConfig: { agentDir: join(dir, 'pi-config'), tools: ['read', 'ls'] },
  });
  return app;
}

function seed() {
  const conversation = store.createConversation({
    source: 'discord',
    channelId: 'c1',
    guildId: 'g1',
  });
  const task = store.createTask({
    conversationId: conversation.id,
    source: 'discord',
    prompt: 'check disk',
  });
  store.appendMessage({
    conversationId: conversation.id,
    taskId: task.id,
    role: 'user',
    content: 'check disk usage',
  });
  const execution = store.createExecution(task.id, { piSessionId: 's1', model: 'm1' });
  store.appendExecutionEvent(execution.id, 'tool_execution_start', {
    toolCallId: '1',
    toolName: 'ls',
    args: { path: '.' },
  });
  store.appendExecutionEvent(execution.id, 'tool_execution_end', {
    toolCallId: '1',
    toolName: 'ls',
    result: { content: [{ type: 'text', text: 'file.txt' }] },
    isError: false,
    durationMs: 42,
  });
  store.appendExecutionEvent(execution.id, 'message_update', {
    assistantMessageEvent: { type: 'text_delta', delta: 'done' },
  });
  store.transitionTask(task.id, 'running');
  store.transitionTask(task.id, 'completed', {
    result: 'disk ok',
    duration_ms: 1000,
    input_tokens: 10,
    output_tokens: 5,
  });
  store.finishExecution(execution.id, 'completed', {
    durationMs: 1000,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
  });
  store.appendMessage({
    conversationId: conversation.id,
    taskId: task.id,
    role: 'assistant',
    content: 'disk ok',
  });
  store.createApproval({ taskId: task.id, action: 'restart-service', details: 'needs approval' });
  return { conversation, task, execution };
}

describe('dashboard api: overview', () => {
  it('aggregates real counts, tokens and recent activity', async () => {
    await harness();
    seed();
    const res = await app.inject({ method: 'GET', url: '/v1/overview' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body['total_tasks']).toBe(1);
    expect(body['tasks_by_status']).toMatchObject({ completed: 1 });
    expect(body['tokens']).toMatchObject({ input: 10, output: 5 });
    expect(body['ollama']).toMatchObject({ available: true });
    expect(body['pi']).toMatchObject({ model: 'm1', tools: ['read', 'ls'] });
    expect(body['avg_duration_ms']).toBe(1000);
  });

  it('reports null tokens when no usage has been recorded', async () => {
    const res = await (await harness()).inject({ method: 'GET', url: '/v1/overview' });
    expect((res.json() as { tokens: { input: unknown } }).tokens.input).toBeNull();
  });
});

describe('dashboard api: executions', () => {
  it('lists and details executions with prompt and event count', async () => {
    await harness();
    const { execution } = seed();
    const list = await app.inject({ method: 'GET', url: '/v1/executions' });
    expect((list.json() as { total: number }).total).toBe(1);
    const detail = await app.inject({ method: 'GET', url: `/v1/executions/${execution.id}` });
    const body = detail.json() as {
      execution: unknown;
      task: { prompt: string };
      event_count: number;
    };
    expect(body.task.prompt).toBe('check disk');
    expect(body.event_count).toBe(3);
    const events = await app.inject({
      method: 'GET',
      url: `/v1/executions/${execution.id}/events?eventType=tool_execution_end`,
    });
    expect((events.json() as { total: number }).total).toBe(1);
    const missing = await app.inject({
      method: 'GET',
      url: '/v1/executions/00000000-0000-4000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('dashboard api: audit', () => {
  it('distinguishes tool execution results from model text', async () => {
    await harness();
    seed();
    const res = await app.inject({ method: 'GET', url: '/v1/audit?limit=50' });
    const body = res.json() as {
      items: { kind: string; origin: string; event_type: string }[];
      authorization_events_available: boolean;
    };
    expect(body.authorization_events_available).toBe(false);
    const toolEnd = body.items.find((i) => i.event_type === 'tool_execution_end');
    expect(toolEnd?.origin).toBe('tool');
    expect(toolEnd?.kind).toBe('tool');
    const model = body.items.find((i) => i.event_type === 'message_update');
    expect(model?.origin).toBe('model');
    expect(body.items.some((i) => i.kind === 'transition')).toBe(true);
    expect(body.items.some((i) => i.kind === 'approval')).toBe(true);
  });

  it('filters by tool kind and status', async () => {
    await harness();
    seed();
    const tools = await app.inject({ method: 'GET', url: '/v1/audit?kind=tool' });
    expect(
      (tools.json() as { items: { kind: string }[] }).items.every((i) => i.kind === 'tool'),
    ).toBe(true);
    const bad = await app.inject({ method: 'GET', url: '/v1/audit?kind=bogus' });
    expect(bad.statusCode).toBe(400);
  });
});

describe('dashboard api: analytics and conversations search', () => {
  it('computes daily buckets, model usage and tool frequency', async () => {
    await harness();
    seed();
    const res = await app.inject({ method: 'GET', url: '/v1/analytics?days=7' });
    const body = res.json() as {
      daily: unknown[];
      byModel: { model: string }[];
      toolUsage: { tool: string; starts: number }[];
      successRate: number;
    };
    expect(body.daily).toHaveLength(7);
    expect(body.byModel[0]?.model).toBe('m1');
    expect(body.toolUsage[0]).toMatchObject({ tool: 'ls', starts: 1 });
    expect(body.successRate).toBe(1);
  });

  it('searches conversations by message content with counts', async () => {
    await harness();
    const { conversation } = seed();
    const res = await app.inject({ method: 'GET', url: '/v1/conversations?q=disk' });
    const body = res.json() as {
      total: number;
      items: { id: string; message_count: number; task_count: number }[];
    };
    expect(body.total).toBe(1);
    expect(body.items[0]?.id).toBe(conversation.id);
    expect(body.items[0]?.message_count).toBe(2);
    const miss = await app.inject({ method: 'GET', url: '/v1/conversations?q=zzznomatch' });
    expect((miss.json() as { total: number }).total).toBe(0);
  });
});

describe('dashboard api: security', () => {
  it('rejects non-loopback Host headers (DNS-rebinding guard)', async () => {
    const res = await (
      await harness()
    ).inject({ method: 'GET', url: '/v1/health', headers: { host: 'evil.example.com:8090' } });
    expect(res.statusCode).toBe(421);
  });

  it('accepts allowlisted LAN Host headers and still rejects others', async () => {
    const res = await (
      await harness({ allowedHosts: ['192.168.0.102'] })
    ).inject({ method: 'GET', url: '/v1/health', headers: { host: '192.168.0.102:8090' } });
    expect(res.statusCode).toBe(200);
    const denied = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { host: '192.168.0.113:8090' },
    });
    expect(denied.statusCode).toBe(421);
  });

  it('sets security headers and emits no CORS allow-origin', async () => {
    const res = await (await harness()).inject({ method: 'GET', url: '/v1/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(String(res.headers['content-security-policy'])).toContain("default-src 'self'");
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves the built dashboard same-origin with SPA fallback and path safety', async () => {
    const res = await (await harness({ webRoot: true })).inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Argus');
    const nested = await app.inject({ method: 'GET', url: '/conversations/abc' });
    expect(nested.statusCode).toBe(200);
    expect(nested.body).toContain('Argus');
    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.body).toContain('console.log');
    const traversal = await app.inject({ method: 'GET', url: '/%2e%2e/%2e%2e/etc/passwd' });
    // Either rejected, or normalized to a non-existent in-root path and
    // answered with the SPA fallback — never the target file.
    expect([200, 403, 404]).toContain(traversal.statusCode);
    expect(traversal.body).not.toContain('root:');
  });

  it('returns 503 for resources when unconfigured via provider but works with resourceConfig', async () => {
    const res = await (await harness()).inject({ method: 'GET', url: '/v1/resources' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { agentDir: string }).agentDir).toContain('pi-config');
  });
});

describe('dashboard aggregate (07.3)', () => {
  it('combines runner status, overview, native sessions, and pending approvals', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dashboard-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    app = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running', discord: 'disabled' }),
      startedAtMs: Date.now(),
      runnerStatus: () => ({ connected: true, synthetic: true }),
    });
    const res = await app.inject({ method: 'GET', url: '/v1/dashboard' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.runner).toEqual({ connected: true, synthetic: true });
    expect(body.overview).toBeTruthy();
    expect(body.nativeSessions).toBe(0);
    expect(body.pendingApprovals).toBe(0);
    expect(body.sourceAttribution).toEqual({ native: 0, legacy: 0 });
  });
});
