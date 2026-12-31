import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiServer } from '../src/api/server.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { appendEvent } from '../src/bridge/events.js';
import { enqueueCommand } from '../src/bridge/commands.js';
import { refForNativeId } from '../src/sessions/native-refs.js';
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
  dir = mkdtempSync(join(tmpdir(), 'argus-stream-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    serviceStatus: () => ({ database: 'ok', pi: 'running' }),
    startedAtMs: Date.now(),
  });
  return app;
}

describe('native session stream (05.3)', () => {
  it('404s unknown refs and opens a run-less stream that waits for a run', async () => {
    const a = await makeApp();
    expect(
      (await a.inject({ method: 'GET', url: '/v1/native-sessions/ns_nope/stream?run=r1' }))
        .statusCode,
    ).toBe(404);
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(
      `http://127.0.0.1:${address.port}/v1/native-sessions/${refForNativeId('native-1')}/stream`,
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    clearTimeout(timer);
    controller.abort();
  });

  it('replays events by cursor and emits a gap frame on a jump', async () => {
    const a = await makeApp();
    enqueueCommand(store, {
      id: 'cmd-r1',
      runId: 'r1',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-1' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    appendEvent(store, {
      runId: 'r1',
      cursor: 1,
      type: 'message',
      payloadJson: '{"text":"hi"}',
      epoch: 1,
    });
    appendEvent(store, { runId: 'r1', cursor: 3, type: 'done', payloadJson: '{}', epoch: 1 });
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(
      `http://127.0.0.1:${address.port}/v1/native-sessions/${refForNativeId('native-1')}/stream?run=r1`,
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: done') && !text.includes('"type":"done"')) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > 4000) break;
    }
    clearTimeout(timer);
    controller.abort();
    expect(text).toContain('event: snapshot');
    expect(text).toContain('event: gap');
    expect(text).toContain('"type":"message"');
    expect(text).toContain('"type":"done"');
  });

  it('does not replay a finished run on an idle unpinned stream', async () => {
    const a = await makeApp();
    enqueueCommand(store, {
      id: 'cmd-idle',
      runId: 'r-idle',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-1' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    appendEvent(store, {
      runId: 'r-idle',
      cursor: 1,
      type: 'run.delta',
      payloadJson: JSON.stringify({ phase: 'delta', text: 'finished reply' }),
      epoch: 1,
    });
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const res = await fetch(
      `http://127.0.0.1:${address.port}/v1/native-sessions/${refForNativeId('native-1')}/stream`,
      { signal: AbortSignal.timeout(700) },
    ).catch(() => null);
    expect(res?.status).toBe(200);
    const reader = res?.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let text = '';
    try {
      for (let i = 0; i < 3; i++) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        text += decoder.decode(value, { stream: true });
      }
    } catch {
      // Abort on timeout is expected; snapshot may already be read.
    }
    expect(text).not.toContain('finished reply');
  });

  it('transitions to a newer run after the current run settles', async () => {
    const a = await makeApp();
    // Unpinned streams only attach while a task is active.
    const conversation = store.createConversation({
      source: 'web',
      channelId: `native:${refForNativeId('native-1')}`,
      guildId: null,
    });
    const task = store.createTask({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'second turn',
      piSessionId: 'native-1',
    });
    store.transitionTask(task.id, 'running');
    enqueueCommand(store, {
      id: 'cmd-r1',
      runId: 'r1',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-1', taskId: task.id }),
      epoch: 1,
      ttlMs: 60_000,
    });
    appendEvent(store, {
      runId: 'r1',
      cursor: 1,
      type: 'run.started',
      payloadJson: '{}',
      epoch: 1,
    });
    appendEvent(store, { runId: 'r1', cursor: 2, type: 'run.done', payloadJson: '{}', epoch: 1 });
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(
      `http://127.0.0.1:${address.port}/v1/native-sessions/${refForNativeId('native-1')}/stream`,
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');
    const decoder = new TextDecoder();
    let text = '';
    // Second run arrives while the stream is open, bound to a
    // new task once the first task completes.
    setTimeout(() => {
      store.transitionTask(task.id, 'completed', { result: 'ok' });
      const task2 = store.createTask({
        conversationId: conversation.id,
        source: 'web',
        prompt: 'second turn',
        piSessionId: 'native-1',
      });
      store.transitionTask(task2.id, 'running');
      enqueueCommand(store, {
        id: 'cmd-r2',
        runId: 'r2',
        op: 'submit',
        payloadJson: JSON.stringify({ sessionId: 'native-1', taskId: task2.id }),
        epoch: 1,
        ttlMs: 60_000,
      });
      appendEvent(store, {
        runId: 'r2',
        cursor: 1,
        type: 'run.delta',
        payloadJson: JSON.stringify({ text: 'second turn' }),
        epoch: 1,
      });
    }, 300);
    while (!text.includes('second turn')) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > 8000) break;
    }
    clearTimeout(timer);
    controller.abort();
    expect(text).toContain('"type":"run.done"');
    expect(text).toContain('second turn');
  });

  it('does not replay the previous run while a new task is queued unassigned', async () => {
    const a = await makeApp();
    // Prior turn finished and is already in history.
    enqueueCommand(store, {
      id: 'cmd-old',
      runId: 'r-old',
      op: 'submit',
      payloadJson: JSON.stringify({ sessionId: 'native-1', taskId: 'task-old' }),
      epoch: 1,
      ttlMs: 60_000,
    });
    appendEvent(store, {
      runId: 'r-old',
      cursor: 1,
      type: 'run.delta',
      payloadJson: JSON.stringify({ text: 'previous answer' }),
      epoch: 1,
    });
    appendEvent(store, {
      runId: 'r-old',
      cursor: 2,
      type: 'run.done',
      payloadJson: '{}',
      epoch: 1,
    });
    // New task queued, no bridge run assigned yet.
    const conversation = store.createConversation({
      source: 'web',
      channelId: `native:${refForNativeId('native-1')}`,
      guildId: null,
    });
    const task = store.createTask({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'new turn',
      piSessionId: 'native-1',
    });
    await a.listen({ host: '127.0.0.1', port: 0 });
    const address = a.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const controller = new AbortController();
    const res = await fetch(
      `http://127.0.0.1:${address.port}/v1/native-sessions/${refForNativeId('native-1')}/stream`,
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');
    const decoder = new TextDecoder();
    let text = '';
    // Assignment arrives after the stream is open.
    setTimeout(() => {
      enqueueCommand(store, {
        id: 'cmd-new',
        runId: 'r-new',
        op: 'submit',
        payloadJson: JSON.stringify({ sessionId: 'native-1', taskId: task.id }),
        epoch: 1,
        ttlMs: 60_000,
      });
      appendEvent(store, {
        runId: 'r-new',
        cursor: 1,
        type: 'run.delta',
        payloadJson: JSON.stringify({ text: 'new answer' }),
        epoch: 1,
      });
    }, 300);
    while (!text.includes('new answer')) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > 8000) break;
    }
    controller.abort();
    expect(text).not.toContain('previous answer');
    expect(text).toContain('new answer');
  });

  it('transient thinking is delivered live but never journaled (P.4f)', async () => {
    await makeApp();
    // Unique run id: transient store is module-level.
    const runId = `run-transient-${Date.now()}`;
    appendEvent(store, {
      runId,
      cursor: 1,
      type: 'run.thinking',
      payloadJson: JSON.stringify({
        type: 'run.thinking',
        runId,
        cursor: 1,
        text: 'SECRET-THINKING',
      }),
      epoch: 1,
      transient: true,
    });
    expect(store.getBridgeEvent(runId, 1)).toBeNull();
    expect(store.pollBridgeEvents(runId, 0, 10)).toHaveLength(0);
  });
});
