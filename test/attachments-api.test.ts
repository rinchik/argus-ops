import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store, type TaskRow } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { MediaStore } from '../src/media/store.js';
import { IngestService, type SubmitInput, type TaskOperations } from '../src/ingest/service.js';
import { createApiServer } from '../src/api/server.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('api-png'),
]);

let dir: string;
let store: Store;
let app: FastifyInstance;

afterEach(async () => {
  await app?.close();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function makeHarness(token?: string) {
  dir = mkdtempSync(join(tmpdir(), 'argus-attach-api-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const mediaStore = new MediaStore(join(dir, 'media'));
  const submissions: SubmitInput[] = [];
  const ops: TaskOperations = {
    submit: (input) => {
      submissions.push(input);
      const task = {
        id: '11111111-1111-4111-8111-111111111111',
        conversation_id: input.conversationId,
        source: input.source,
        status: 'queued',
        prompt: input.prompt,
        result: null,
        error: null,
        pi_session_id: null,
        model: null,
        follow_up_count: 0,
        created_at: new Date().toISOString(),
        started_at: null,
        finished_at: null,
        duration_ms: null,
        input_tokens: null,
        output_tokens: null,
        cache_read_tokens: null,
        cache_write_tokens: null,
      } as TaskRow;
      return Promise.resolve({ task, rejection: null });
    },
    continueTask: () => Promise.resolve({ task: null, rejection: 'not in test' }),
    cancel: () => Promise.resolve({ ok: false, reason: 'not in test' }),
    getTask: () => null,
    getConversation: (id) => ({ id, source: 'web' }),
    listTasksForConversation: () => ({ items: [], total: 0, limit: 10, offset: 0 }),
    createConversation: ({ source, channelId, guildId }) => {
      const row = store.createConversation({ source, channelId, guildId });
      return { id: row.id };
    },
    findConversation: () => null,
    recordMessage: () => undefined,
  };
  const ingest = new IngestService(
    ops,
    createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
  );
  app = await createApiServer({
    store,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    token,
    serviceStatus: () => ({ database: 'ok', pi: 'running' }),
    startedAtMs: Date.now(),
    ingest,
    taskOps: ops,
    mediaStore,
  });
  return { app, store, mediaStore, submissions };
}

describe('attachment upload/download', () => {
  it('uploads raw bytes, sniffs type, and downloads by id', async () => {
    const h = await makeHarness();
    const up = await h.app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'shot.png' },
      payload: PNG,
    });
    expect(up.statusCode).toBe(201);
    const { attachment } = up.json() as { attachment: { id: string; mimeType: string } };
    expect(attachment.mimeType).toBe('image/png');

    // Download resolves from the upload row alone (no hand seeding).
    const down = await h.app.inject({ method: 'GET', url: `/v1/attachments/${attachment.id}` });
    expect(down.statusCode).toBe(200);
    expect(down.headers['content-type']).toBe('image/png');
    expect(down.rawPayload.equals(PNG)).toBe(true);
  });

  it('rejects unsupported bytes and unknown ids', async () => {
    const h = await makeHarness();
    const bad = await h.app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'x.bin' },
      payload: Buffer.from([0x00, 0x01, 0x02]),
    });
    expect(bad.statusCode).toBe(400);
    const missing = await h.app.inject({
      method: 'GET',
      url: `/v1/attachments/${'0'.repeat(64)}.png`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('requires auth when a token is configured', async () => {
    const h = await makeHarness('secret');
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'shot.png' },
      payload: PNG,
    });
    expect(res.statusCode).toBe(401);
  });

  it('submits a task with attachmentIds and rejects unknown ids', async () => {
    const h = await makeHarness();
    const stored = h.mediaStore.save(PNG, 'shot.png', 'web');
    const conversation = h.store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const message = h.store.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: 'shot',
    });
    h.store.createAttachment({
      id: stored.id,
      messageId: message.id,
      taskId: null,
      filename: stored.filename,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
      source: 'web',
    });
    const ok = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: 'describe', attachmentIds: [stored.id] },
    });
    expect(ok.statusCode).toBe(201);
    expect(h.submissions[0]?.attachments).toHaveLength(1);
    expect(h.submissions[0]?.attachments?.[0]?.id).toBe(stored.id);

    const bad = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: 'describe', attachmentIds: ['f'.repeat(64) + '.png'] },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('upload then submit uses the returned id without hand-seeded metadata', async () => {
    const h = await makeHarness();
    const up = await h.app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'shot.png' },
      payload: PNG,
    });
    expect(up.statusCode).toBe(201);
    const { attachment } = up.json() as { attachment: { id: string } };
    expect(h.store.getUnboundAttachment(attachment.id)).not.toBeNull();
    const ok = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { prompt: 'describe', attachmentIds: [attachment.id] },
    });
    expect(ok.statusCode).toBe(201);
    expect(h.submissions[0]?.attachments).toHaveLength(1);
  });

  it('accepts an attachment alone, with no prompt', async () => {
    const h = await makeHarness();
    const stored = h.mediaStore.save(PNG, 'shot.png', 'web');
    // Upload row via the public route for identical bytes.
    const up = await h.app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'shot.png' },
      payload: PNG,
    });
    expect(up.statusCode).toBe(201);
    void stored;
    const ok = await h.app.inject({
      method: 'POST',
      url: '/v1/tasks',
      payload: { attachmentIds: [stored.id] },
    });
    expect(ok.statusCode).toBe(201);
    expect(h.submissions[0]?.attachments).toHaveLength(1);
  });
});
