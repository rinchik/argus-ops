import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type { Store, TaskRow } from '../db/store.js';
import { isTaskStatus } from '../domain/task.js';
import type { AdapterState } from '../core/types.js';

/**
 * Minimal versioned REST API (read-only operational surface).
 *
 * Bound to loopback by default; when ARGUS_API_TOKEN is set, every endpoint
 * except /v1/health requires a bearer token. No frontend is part of this
 * baseline (see docs/api.md).
 */

export interface ReadinessChecks {
  readonly database: 'ok' | 'error';
  readonly pi: 'running' | 'stopped';
  readonly discord: AdapterState;
}

export interface ApiServerOptions {
  readonly store: Store;
  readonly metrics: MetricsRegistry;
  readonly logger: Logger;
  readonly token?: string;
  readonly readiness: () => ReadinessChecks;
  readonly startedAtMs: number;
}

const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const taskListSchema = paginationSchema.extend({
  status: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      if (!isTaskStatus(value)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid status: ${value}` });
        return z.NEVER;
      }
      return value;
    }),
});

const messagesQuerySchema = paginationSchema.extend({
  q: z.string().max(500).optional(),
});

const eventsQuerySchema = paginationSchema.extend({
  executionId: z.string().uuid().optional(),
  afterSeq: z.coerce.number().int().min(0).optional(),
});

interface ErrorBody {
  error: { code: string; message: string };
}

export async function createApiServer(options: ApiServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!options.token) return; // loopback-only binding is the baseline control
    const header = req.headers.authorization;
    if (header !== `Bearer ${options.token}`) {
      const body: ErrorBody = {
        error: { code: 'unauthorized', message: 'missing or invalid bearer token' },
      };
      await reply.code(401).send(body);
    }
  };

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/health')) {
      await requireAuth(req, reply);
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    options.logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      'api request failed',
    );
    const body: ErrorBody = { error: { code: 'internal_error', message: 'internal error' } };
    void reply.code(500).send(body);
  });

  app.setNotFoundHandler((req, reply) => {
    const body: ErrorBody = {
      error: { code: 'not_found', message: `no route for ${req.method} ${req.url}` },
    };
    void reply.code(404).send(body);
  });

  // --- health & readiness ---------------------------------------------------

  app.get('/v1/health', () => ({
    status: 'ok',
    uptime_seconds: Math.round((Date.now() - options.startedAtMs) / 1000),
  }));

  app.get('/v1/ready', (_req, reply) => {
    const checks = options.readiness();
    const ready =
      checks.database === 'ok' &&
      checks.pi === 'running' &&
      (checks.discord === 'disabled' || checks.discord === 'connected');
    const body = { ready, checks };
    if (!ready) {
      reply.code(503);
    }
    return body;
  });

  // --- tasks --------------------------------------------------------------------

  app.get('/v1/tasks', async (req, reply) => {
    const parsed = taskListSchema.safeParse(req.query);
    if (!parsed.success) {
      const body: ErrorBody = {
        error: {
          code: 'invalid_query',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      };
      return reply.code(400).send(body);
    }
    const page = options.store.listTasks({
      status: parsed.data.status,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return {
      items: page.items.map(publicTask),
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  });

  app.get('/v1/tasks/:id', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      const body: ErrorBody = { error: { code: 'invalid_id', message: 'task id must be a uuid' } };
      return reply.code(400).send(body);
    }
    const task = options.store.getTask(params.data.id);
    if (!task) {
      const body: ErrorBody = { error: { code: 'not_found', message: 'task not found' } };
      return reply.code(404).send(body);
    }
    const executions = options.store.listExecutions(task.id);
    const history = options.store.listStatusHistory(task.id);
    return { task: publicTask(task), executions, status_history: history };
  });

  app.get('/v1/tasks/:id/events', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      const body: ErrorBody = { error: { code: 'invalid_id', message: 'task id must be a uuid' } };
      return reply.code(400).send(body);
    }
    const query = eventsQuerySchema.safeParse(req.query);
    if (!query.success) {
      const body: ErrorBody = {
        error: { code: 'invalid_query', message: 'invalid query parameters' },
      };
      return reply.code(400).send(body);
    }
    const task = options.store.getTask(params.data.id);
    if (!task) {
      const body: ErrorBody = { error: { code: 'not_found', message: 'task not found' } };
      return reply.code(404).send(body);
    }
    const executions = options.store.listExecutions(task.id);
    const target = query.data.executionId
      ? executions.find((execution) => execution.id === query.data.executionId)
      : executions.at(-1);
    if (!target) {
      const body: ErrorBody = {
        error: { code: 'not_found', message: 'execution not found for this task' },
      };
      return reply.code(404).send(body);
    }
    const page = options.store.listExecutionEvents(target.id, {
      limit: query.data.limit,
      offset: query.data.offset,
      afterSeq: query.data.afterSeq,
    });
    return {
      execution_id: target.id,
      items: page.items,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  });

  // --- conversations ---------------------------------------------------------------

  app.get('/v1/conversations', (req, reply) => {
    const parsed = paginationSchema.safeParse(req.query);
    if (!parsed.success) {
      const body: ErrorBody = {
        error: {
          code: 'invalid_query',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      };
      return reply.code(400).send(body);
    }
    const page = options.store.listConversations(parsed.data.limit, parsed.data.offset);
    return { items: page.items, total: page.total, limit: page.limit, offset: page.offset };
  });

  app.get('/v1/conversations/:id/messages', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      const body: ErrorBody = {
        error: { code: 'invalid_id', message: 'conversation id must be a uuid' },
      };
      return reply.code(400).send(body);
    }
    const query = messagesQuerySchema.safeParse(req.query);
    if (!query.success) {
      const body: ErrorBody = {
        error: { code: 'invalid_query', message: 'invalid query parameters' },
      };
      return reply.code(400).send(body);
    }
    const conversation = options.store.getConversation(params.data.id);
    if (!conversation) {
      const body: ErrorBody = { error: { code: 'not_found', message: 'conversation not found' } };
      return reply.code(404).send(body);
    }
    const page = options.store.listMessages(conversation.id, {
      limit: query.data.limit,
      offset: query.data.offset,
      q: query.data.q,
    });
    return { items: page.items, total: page.total, limit: page.limit, offset: page.offset };
  });

  // --- metrics -------------------------------------------------------------------------

  app.get('/v1/metrics', (_req, reply) => {
    void reply.header('content-type', 'text/plain; version=0.0.4; charset=utf-8');
    return options.metrics.expose();
  });

  return app;
}

/** Public projection of a task row (explicit field list; nothing internal leaks). */
function publicTask(task: TaskRow) {
  return {
    id: task.id,
    conversation_id: task.conversation_id,
    source: task.source,
    status: task.status,
    prompt: task.prompt,
    result: task.result,
    error: task.error,
    pi_session_id: task.pi_session_id,
    model: task.model,
    follow_up_count: task.follow_up_count,
    created_at: task.created_at,
    started_at: task.started_at,
    finished_at: task.finished_at,
    duration_ms: task.duration_ms,
    input_tokens: task.input_tokens,
    output_tokens: task.output_tokens,
    cache_read_tokens: task.cache_read_tokens,
    cache_write_tokens: task.cache_write_tokens,
  };
}
