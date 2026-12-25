import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { FileSessionManager } from '../../sessions/file-registry.js';
import { refForNativeId } from '../../sessions/native-refs.js';

const createSchema = z.object({
  projectScope: z.string().min(1).max(500).optional(),
  title: z.string().min(1).max(200).optional(),
});

const renameSchema = z.object({ title: z.string().min(1).max(200) });

/**
 * Native session mapping API (task 05.1). Clients only ever
 * see opaque refs; native ids and file paths stay server-side.
 * Busy sessions reject resume; unknown/foreign refs are 404.
 */
export function registerNativeSessionRoutes(
  app: FastifyInstance,
  options: { store: Store; sessionDir?: string },
): void {
  const files = options.sessionDir ? new FileSessionManager(options.sessionDir) : null;

  const view = (
    row: ReturnType<Store['getNativeSessionByRef']> & object,
  ): Record<string, unknown> => {
    const file = files?.list().find((summary) => summary.id === row.native_id);
    return {
      ref: row.ref,
      title: row.title,
      projectScope: row.project_scope,
      parentRef: row.parent_native_id ? refForNativeId(row.parent_native_id) : null,
      busy: row.busy === 1,
      messageCount: file?.messageCount ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  app.get('/v1/native-sessions', (req, reply) => {
    const query = new URL(req.url, 'http://localhost').searchParams;
    const limit = Number.parseInt(query.get('limit') ?? '50', 10);
    const offset = Number.parseInt(query.get('offset') ?? '0', 10);
    if (!Number.isFinite(limit) || !Number.isFinite(offset) || limit < 1 || offset < 0) {
      return reply.code(400).send({ error: { code: 'invalid_query', message: 'bad pagination' } });
    }
    const items = options.store.listNativeSessions({
      projectScope: query.get('projectScope') ?? undefined,
      limit,
      offset,
    });
    return { items: items.map(view), limit, offset };
  });

  app.get('/v1/native-sessions/:ref', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    return view(row);
  });

  app.get('/v1/native-sessions/:ref/history', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    const file = files?.list().find((summary) => summary.id === row.native_id);
    // Usage is reported only when actually measured; otherwise
    // it is labeled unknown and never merged into Argus totals.
    return {
      ref: row.ref,
      title: row.title,
      messageCount: file?.messageCount ?? null,
      usage: 'unknown',
      source: 'native',
      updatedAt: row.updated_at,
    };
  });

  app.post('/v1/native-sessions/:ref/link-task', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    const parsed = z.object({ taskId: z.string().min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'taskId is required' } });
    }
    const task = options.store.getTask(parsed.data.taskId);
    if (!task) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'task not found' } });
    }
    options.store.setTaskPiSessionId(task.id, row.native_id);
    return { ok: true, ref: row.ref };
  });

  app.post('/v1/native-sessions', (req, reply) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'bad create body' } });
    }
    const nativeId = randomUUID();
    const row = options.store.upsertNativeSession({
      nativeId,
      ref: refForNativeId(nativeId),
      title: parsed.data.title,
      projectScope: parsed.data.projectScope,
    });
    return reply.code(201).send(view(row));
  });

  app.post('/v1/native-sessions/:ref/resume', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (row.busy === 1) {
      return reply
        .code(409)
        .send({ error: { code: 'session_busy', message: 'session has an active turn' } });
    }
    options.store.setNativeSessionBusy(row.ref, true);
    return { ok: true, ref: row.ref };
  });

  app.post('/v1/native-sessions/:ref/fork', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    const nativeId = randomUUID();
    const forked = options.store.upsertNativeSession({
      nativeId,
      ref: refForNativeId(nativeId),
      title: row.title ? `${row.title} (fork)` : null,
      projectScope: row.project_scope,
      parentNativeId: row.native_id,
    });
    return reply.code(201).send(view(forked));
  });

  app.post('/v1/native-sessions/:ref/rename', (req, reply) => {
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'title is required' } });
    }
    const ref = (req.params as { ref: string }).ref;
    if (!options.store.renameNativeSession(ref, parsed.data.title)) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    return { ok: true, ref };
  });
}
