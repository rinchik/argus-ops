import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type { Store, TaskRow } from '../db/store.js';
import { isTaskStatus } from '../domain/task.js';
import type { AdapterState } from '../core/types.js';
import {
  collectResourceInventory,
  type CollectResourcesOptions,
  type ResourceInventory,
} from '../pi/resources.js';
import type { OllamaProbeResult } from '../pi/ollama.js';
import type { IngestService, TaskOperations } from '../ingest/service.js';
import { MAX_ATTACHMENTS_PER_MESSAGE, type MediaStore } from '../media/store.js';

/**
 * Versioned REST API: read-only operational surface plus the three
 * web-chat write endpoints (POST /v1/tasks, …/continue, …/cancel),
 * which go through the shared ingest pipeline (Phase 7, ADR-0020).
 *
 * Bound to loopback by default. When ARGUS_API_TOKEN is set, every
 * endpoint except /v1/health requires a bearer token; non-loopback
 * requests are rejected without a token even when none is configured
 * (fail closed, D8).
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
  /** Extra hostnames accepted in the Host header (default: loopback only). */
  readonly allowedHosts?: readonly string[];
  /** Built frontend directory (dist/web). When present, served same-origin. */
  readonly webRoot?: string;
  /** Live Pi resource inventory provider (filesystem + RPC diagnostics). */
  readonly resources?: () => Promise<ResourceInventory>;
  /** Shared ingest pipeline for the web-chat write endpoints (Phase 7). */
  readonly ingest?: IngestService;
  /** Task operations used by write endpoints (same instance as channels). */
  readonly taskOps?: TaskOperations;
  /** Filesystem-only fallback configuration for /v1/resources. */
  readonly resourceConfig?: CollectResourcesOptions;
  /** Ollama connectivity probe for the overview. */
  readonly ollama?: () => Promise<OllamaProbeResult>;
  /** Phase 10 media store for upload/download endpoints. */
  readonly mediaStore?: MediaStore;
  /** Configured provider/model/tools for the overview. */
  readonly piInfo?: {
    readonly provider: string | null;
    readonly model: string | null;
    readonly tools: readonly string[];
  };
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
  from: z.string().max(32).optional(),
  to: z.string().max(32).optional(),
  kind: z
    .enum(['task', 'command', 'ack', 'result', 'error', 'progress', 'denied', 'system'])
    .optional(),
  direction: z.enum(['inbound', 'outbound']).optional(),
});

const dateQuery = z.string().max(32).optional();

const conversationsQuerySchema = paginationSchema.extend({
  q: z.string().max(500).optional(),
  from: dateQuery,
  to: dateQuery,
});

const tasksQuerySchema = taskListSchema.extend({
  q: z.string().max(500).optional(),
  conversationId: z.string().uuid().optional(),
  from: dateQuery,
  to: dateQuery,
});

const executionsQuerySchema = paginationSchema.extend({
  status: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      if (!['running', 'completed', 'failed', 'cancelled', 'interrupted'].includes(value)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid status: ${value}` });
        return z.NEVER;
      }
      return value as 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    }),
  model: z.string().max(200).optional(),
  taskId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
  from: dateQuery,
  to: dateQuery,
});

const executionEventsQuerySchema = paginationSchema.extend({
  afterSeq: z.coerce.number().int().min(0).optional(),
  eventType: z.string().max(100).optional(),
});

const auditQuerySchema = paginationSchema.extend({
  kind: z.enum(['transition', 'tool', 'execution', 'model', 'approval']).optional(),
  eventType: z.string().max(100).optional(),
  status: z.string().max(50).optional(),
  model: z.string().max(200).optional(),
  taskId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
  from: dateQuery,
  to: dateQuery,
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

  // Raw-byte upload transport for POST /v1/attachments (Phase 10): no
  // multipart plugin dependency — the body is the file bytes, the
  // filename travels in the x-filename header.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  );

  const isLoopbackRequest = (req: FastifyRequest): boolean => {
    const addr = req.socket.remoteAddress ?? '';
    return (
      addr === '127.0.0.1' || addr === '::1' || addr.startsWith('::ffff:127.') || addr === '' // test inject without a socket address: treat as local
    );
  };

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    // Fail closed off-loopback: without a configured token there is no
    // way to authenticate a remote caller (Phase 7 / D8).
    if (!options.token && !isLoopbackRequest(req)) {
      const body: ErrorBody = {
        error: {
          code: 'unauthorized',
          message: 'non-loopback requests require ARGUS_API_TOKEN',
        },
      };
      await reply.code(401).send(body);
      return;
    }
    if (!options.token) return; // loopback-only binding is the baseline control
    const header = req.headers.authorization ?? '';
    const expected = `Bearer ${options.token}`;
    const a = Buffer.from(header);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      const body: ErrorBody = {
        error: { code: 'unauthorized', message: 'missing or invalid bearer token' },
      };
      await reply.code(401).send(body);
    }
  };

  const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
  const allowedHosts = new Set([
    ...LOOPBACK_HOSTS,
    ...(options.allowedHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean),
  ]);
  const hostAllowed = (req: FastifyRequest): boolean => {
    const raw = req.headers.host;
    if (!raw) return true; // no Host header (HTTP/1.0 / test inject without host)
    const host = raw.startsWith('[')
      ? raw.slice(1, raw.indexOf(']')).toLowerCase()
      : (raw.split(':')[0]?.toLowerCase() ?? '');
    return allowedHosts.has(host);
  };

  app.addHook('onRequest', async (req, reply) => {
    // Security headers on every response. No CORS headers are ever emitted:
    // the dashboard is same-origin, so cross-origin browser access is denied
    // by default (and by the Host check below).
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    // DNS-rebinding guard: a browser resolving a hostile name to 127.0.0.1
    // would send that name as Host. Only loopback/allowlisted names pass.
    if (!hostAllowed(req)) {
      const body: ErrorBody = {
        error: { code: 'forbidden_host', message: 'host header is not allowed' },
      };
      await reply.code(421).send(body);
      return;
    }
    if (req.url.startsWith('/v1/') && !req.url.startsWith('/v1/health')) {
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
    // SPA fallback for the built dashboard; API misses stay JSON 404s.
    if (
      !req.url.startsWith('/v1/') &&
      req.method === 'GET' &&
      options.webRoot &&
      isHtmlRequest(req)
    ) {
      const index = join(options.webRoot, 'index.html');
      if (existsSync(index)) {
        return reply
          .header('content-type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-cache')
          .send(readFileSync(index));
      }
    }
    const body: ErrorBody = {
      error: { code: 'not_found', message: `no route for ${req.method} ${req.url}` },
    };
    void reply.code(404).send(body);
  });

  // --- static dashboard (same origin) ------------------------------------------
  if (options.webRoot) {
    const MIME: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.map': 'application/json; charset=utf-8',
    };
    app.get('/*', async (req, reply) => {
      if (req.url.startsWith('/v1/'))
        return reply
          .code(404)
          .send({ error: { code: 'not_found', message: `no route for ${req.method} ${req.url}` } });
      const urlPath = decodeURIComponent(req.url.split('?')[0] ?? '/');
      const resolved = normalize(
        join(options.webRoot as string, urlPath === '/' ? 'index.html' : urlPath),
      );
      const root = normalize(options.webRoot as string);
      if (resolved !== root && !resolved.startsWith(root + sep)) {
        return reply
          .code(403)
          .send({ error: { code: 'forbidden', message: 'path outside web root' } });
      }
      try {
        if (existsSync(resolved) && statSync(resolved).isFile()) {
          return reply
            .header('content-type', MIME[extname(resolved)] ?? 'application/octet-stream')
            .header(
              'Cache-Control',
              resolved.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
            )
            .send(readFileSync(resolved));
        }
      } catch {
        /* fall through to SPA fallback */
      }
      // Unknown client-side route -> index.html (History API fallback).
      const index = join(options.webRoot as string, 'index.html');
      if (existsSync(index)) {
        return reply
          .header('content-type', 'text/html; charset=utf-8')
          .header('Cache-Control', 'no-cache')
          .send(readFileSync(index));
      }
      return reply.code(404).send({ error: { code: 'not_found', message: 'dashboard not built' } });
    });
  }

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
    const parsed = tasksQuerySchema.safeParse(req.query);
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
      conversationId: parsed.data.conversationId,
      q: parsed.data.q,
      from: parsed.data.from,
      to: parsed.data.to,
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
    return {
      task: publicTask(task),
      executions,
      status_history: history,
      approvals: options.store.listApprovals(task.id),
    };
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

  // --- web-chat write endpoints (Phase 7) -------------------------------------
  // The only write paths in the API. They go through the same ingest
  // pipeline as channel adapters (source='web'); no second engine path.
  const submitTaskSchema = z
    .object({
      prompt: z.string().trim().max(8000).optional(),
      conversationId: z.string().uuid().optional(),
      /** Phase 10: ids from POST /v1/attachments (never base64 in JSON). */
      attachmentIds: z
        .array(z.string().min(1).max(200))
        .max(MAX_ATTACHMENTS_PER_MESSAGE)
        .optional(),
    })
    .refine((value) => (value.prompt?.length ?? 0) > 0 || (value.attachmentIds?.length ?? 0) > 0, {
      message: 'prompt or attachmentIds is required',
    });
  const continueTaskSchema = z.object({
    prompt: z.string().trim().min(1).max(8000),
  });
  const WEB_CHANNEL_ID = 'web-default';

  function webIngestUnavailable(): ErrorBody {
    return {
      error: { code: 'write_api_unavailable', message: 'web chat write endpoints not configured' },
    };
  }

  app.post('/v1/tasks', async (req, reply) => {
    if (!options.ingest || !options.taskOps) return reply.code(503).send(webIngestUnavailable());
    const parsed = submitTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'invalid_body',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }
    // Phase 10: resolve uploaded attachment ids to stored refs; unknown
    // or missing ids fail the request before any task is created.
    let attachments:
      { id: string; filename: string; mimeType: string; sizeBytes: number }[] | undefined;
    if (parsed.data.attachmentIds?.length) {
      if (!options.mediaStore) return reply.code(503).send(webIngestUnavailable());
      attachments = [];
      for (const id of parsed.data.attachmentIds) {
        const row = options.store.getAttachment(id);
        const read = row ? options.mediaStore.read(id) : null;
        if (!row || !read) {
          return reply.code(400).send({
            error: { code: 'unknown_attachment', message: `attachment ${id} not found` },
          });
        }
        attachments.push({
          id: row.id,
          filename: row.filename,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
        });
      }
    }
    let conversationId: string | null = null;
    let lastReply: string | null = null;
    const result = await options.ingest.handle(
      {
        source: 'web',
        externalChannelId: WEB_CHANNEL_ID,
        externalGuildId: null,
        senderId: 'web',
        senderDisplayName: 'Web chat',
        externalMessageId: randomUUID(),
        sentAt: new Date().toISOString(),
        text: parsed.data.prompt ?? '',
        commandPrefix: '!',
        conversationId: parsed.data.conversationId,
        attachments,
      },
      (id, text, kind) => {
        conversationId = id;
        lastReply = text;
        try {
          options.taskOps?.recordMessage({
            conversationId: id,
            taskId: null,
            role: 'assistant',
            content: text,
            direction: 'outbound',
            kind,
            senderDisplayName: 'Argus Ops',
          });
        } catch {
          /* recording is best-effort; the reply still goes out */
        }
        return Promise.resolve();
      },
      (id) => {
        conversationId = id;
      },
    );
    if (result?.rejection) {
      return reply.code(422).send({
        error: { code: 'rejected', message: result.rejection },
      });
    }
    if (result?.task) {
      return reply.code(201).send({
        task: publicTask(result.task),
        conversation_id: conversationId,
      });
    }
    // Command reply (e.g. !status via the composer).
    return { conversation_id: conversationId, reply: lastReply };
  });

  // --- attachments (Phase 10/11) ---------------------------------------------------

  app.post('/v1/attachments', async (req, reply) => {
    if (!options.mediaStore) return reply.code(503).send(webIngestUnavailable());
    if (!Buffer.isBuffer(req.body)) {
      return reply.code(400).send({
        error: { code: 'invalid_body', message: 'upload body must be raw file bytes' },
      });
    }
    const filename = String(req.headers['x-filename'] ?? 'attachment');
    try {
      const stored = options.mediaStore.save(req.body, filename, 'web');
      return reply.code(201).send({
        attachment: {
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        },
      });
    } catch {
      return reply.code(400).send({
        error: {
          code: 'invalid_attachment',
          message: 'attachment rejected (empty, oversize, or unsupported type)',
        },
      });
    }
  });

  app.get('/v1/attachments/:id', async (req, reply) => {
    if (!options.mediaStore) return reply.code(503).send(webIngestUnavailable());
    const params = z.object({ id: z.string().min(1).max(200) }).safeParse(req.params);
    if (!params.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_id', message: 'invalid attachment id' } });
    }
    const row = options.store.getAttachment(params.data.id);
    const read = row ? options.mediaStore.read(params.data.id) : null;
    if (!row || !read) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'attachment not found' } });
    }
    reply.header('Content-Type', read.mimeType);
    reply.header(
      'Content-Disposition',
      `attachment; filename="${row.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    );
    return reply.send(read.data);
  });

  app.post('/v1/tasks/:id/continue', async (req, reply) => {
    if (!options.ingest || !options.taskOps) return reply.code(503).send(webIngestUnavailable());
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({
        error: { code: 'invalid_id', message: 'task id must be a uuid' },
      });
    }
    const parsed = continueTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'invalid_body',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }
    const original = options.taskOps.getTask(params.data.id);
    if (!original) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'task not found' } });
    }
    const result = await options.ingest.handle(
      {
        source: 'web',
        externalChannelId: WEB_CHANNEL_ID,
        externalGuildId: null,
        senderId: 'web',
        senderDisplayName: 'Web chat',
        externalMessageId: randomUUID(),
        sentAt: new Date().toISOString(),
        text: `!continue ${params.data.id} ${parsed.data.prompt}`,
        commandPrefix: '!',
        conversationId: original.conversation_id,
      },
      () => Promise.resolve(),
    );
    if (result?.rejection) {
      return reply.code(422).send({
        error: { code: 'rejected', message: result.rejection },
      });
    }
    if (!result?.task) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'task not found' } });
    }
    return reply.code(201).send({
      task: publicTask(result.task),
      conversation_id: original.conversation_id,
    });
  });

  app.post('/v1/tasks/:id/cancel', async (req, reply) => {
    if (!options.taskOps) return reply.code(503).send(webIngestUnavailable());
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({
        error: { code: 'invalid_id', message: 'task id must be a uuid' },
      });
    }
    const task = options.taskOps.getTask(params.data.id);
    if (!task) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'task not found' } });
    }
    const result = await options.taskOps.cancel(params.data.id, task.conversation_id);
    if (!result.ok) {
      return reply.code(409).send({
        error: { code: 'not_cancellable', message: result.reason ?? 'cannot cancel' },
      });
    }
    return { ok: true, task_id: params.data.id };
  });

  // --- conversations ---------------------------------------------------------------

  app.get('/v1/conversations', (req, reply) => {
    const parsed = conversationsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const body: ErrorBody = {
        error: {
          code: 'invalid_query',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      };
      return reply.code(400).send(body);
    }
    const page = options.store.searchConversations({
      limit: parsed.data.limit,
      offset: parsed.data.offset,
      q: parsed.data.q,
      from: parsed.data.from,
      to: parsed.data.to,
    });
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
      from: query.data.from,
      to: query.data.to,
      kind: query.data.kind,
      direction: query.data.direction,
    });
    return {
      items: page.items.map((message) => ({
        ...message,
        attachments: options.store.listAttachmentsForMessage(message.id),
      })),
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  });

  // --- overview / executions / audit / analytics ------------------------------------

  app.get('/v1/overview', async () => {
    const stats = options.store.getOverview();
    const checks = options.readiness();
    const ollama = options.ollama
      ? await options.ollama().catch(() => ({
          available: false,
          baseUrl: null,
          models: [],
          error: 'ollama probe failed',
        }))
      : ({
          available: false,
          baseUrl: null,
          models: [],
          error: 'ollama probe not configured',
        } as OllamaProbeResult);
    return {
      uptime_seconds: Math.round((Date.now() - options.startedAtMs) / 1000),
      checks,
      ollama,
      pi: {
        running: checks.pi === 'running',
        provider: options.piInfo?.provider ?? null,
        model: options.piInfo?.model ?? null,
        tools: options.piInfo?.tools ?? [],
      },
      tasks_by_status: stats.tasksByStatus,
      executions_by_status: stats.executionsByStatus,
      active_tasks: options.store.listActiveTasks().map(publicTask),
      total_tasks: stats.totalTasks,
      total_executions: stats.totalExecutions,
      total_conversations: stats.totalConversations,
      total_messages: stats.totalMessages,
      tokens: {
        input: stats.inputTokens,
        output: stats.outputTokens,
        cache_read: stats.cacheReadTokens,
        cache_write: stats.cacheWriteTokens,
        executions_with_usage: stats.executionsWithUsage,
      },
      avg_duration_ms: stats.avgDurationMs,
      recent_tasks: stats.recentTasks.map(publicTask),
      recent_messages: stats.recentMessages,
    };
  });

  app.get('/v1/executions', async (req, reply) => {
    const parsed = executionsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'invalid_query',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }
    const page = options.store.listExecutionSummaries({
      status: parsed.data.status,
      model: parsed.data.model,
      taskId: parsed.data.taskId,
      conversationId: parsed.data.conversationId,
      from: parsed.data.from,
      to: parsed.data.to,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return { items: page.items, total: page.total, limit: page.limit, offset: page.offset };
  });

  app.get('/v1/executions/:id', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success)
      return reply
        .code(400)
        .send({ error: { code: 'invalid_id', message: 'execution id must be a uuid' } });
    const detail = options.store.getExecutionSummary(params.data.id);
    if (!detail)
      return reply.code(404).send({ error: { code: 'not_found', message: 'execution not found' } });
    const events = options.store.listExecutionEvents(params.data.id, { limit: 1, offset: 0 });
    return {
      execution: detail.execution,
      task: publicTask(detail.task),
      conversation: detail.conversation,
      event_count: events.total,
      status_history: options.store.listStatusHistory(detail.task.id),
      approvals: options.store.listApprovals(detail.task.id),
    };
  });

  app.get('/v1/executions/:id/events', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success)
      return reply
        .code(400)
        .send({ error: { code: 'invalid_id', message: 'execution id must be a uuid' } });
    const query = executionEventsQuerySchema.safeParse(req.query);
    if (!query.success)
      return reply
        .code(400)
        .send({ error: { code: 'invalid_query', message: 'invalid query parameters' } });
    if (!options.store.getExecution(params.data.id))
      return reply.code(404).send({ error: { code: 'not_found', message: 'execution not found' } });
    const page = options.store.listExecutionEvents(params.data.id, {
      limit: query.data.limit,
      offset: query.data.offset,
      afterSeq: query.data.afterSeq,
      eventType: query.data.eventType,
    });
    return {
      execution_id: params.data.id,
      items: page.items,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  });

  app.get('/v1/audit', async (req, reply) => {
    const parsed = auditQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'invalid_query',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }
    const page = options.store.listAudit({
      kind: parsed.data.kind,
      eventType: parsed.data.eventType,
      status: parsed.data.status,
      model: parsed.data.model,
      taskId: parsed.data.taskId,
      conversationId: parsed.data.conversationId,
      from: parsed.data.from,
      to: parsed.data.to,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return {
      items: page.items,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
      authorization_events_available: false,
    };
  });

  app.get('/v1/approvals', () => {
    const items = options.store.listAllApprovals(200);
    return { items, total: items.length, limit: 200, offset: 0 };
  });

  app.get('/v1/analytics', async (req, reply) => {
    const parsed = z
      .object({ days: z.coerce.number().int().min(1).max(365).default(30) })
      .safeParse(req.query);
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: { code: 'invalid_query', message: 'days must be 1..365' } });
    return options.store.getAnalytics(parsed.data.days);
  });

  app.get('/v1/resources', async (_req, reply) => {
    try {
      if (options.resources) return await options.resources();
      if (options.resourceConfig) return collectResourceInventory(options.resourceConfig);
      return reply
        .code(503)
        .send({ error: { code: 'unavailable', message: 'resource inventory is not configured' } });
    } catch (err) {
      options.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'resource inventory failed',
      );
      return reply
        .code(503)
        .send({ error: { code: 'unavailable', message: 'resource inventory unavailable' } });
    }
  });

  // Live snapshot stream. No new infrastructure: pushes the same read-only
  // aggregates the overview endpoint serves, every 2s. Clients fall back
  // to polling /v1/overview when EventSource is unavailable or a token
  // is configured (EventSource cannot set Authorization headers).
  app.get('/v1/stream', async (req, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let closed = false;
    const sendSnapshot = (): void => {
      if (closed) return;
      try {
        const stats = options.store.getOverview();
        raw.write(
          `event: snapshot\ndata: ${JSON.stringify({ at: new Date().toISOString(), checks: options.readiness(), tasks_by_status: stats.tasksByStatus, active_task_ids: options.store.listActiveTasks().map((t) => t.id) })}\n\n`,
        );
      } catch {
        closed = true;
      }
    };
    sendSnapshot();
    const timer = setInterval(sendSnapshot, 2000);
    timer.unref?.();
    req.raw.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
    return reply;
  });

  // --- metrics -------------------------------------------------------------------------

  app.get('/v1/metrics', (_req, reply) => {
    void reply.header('content-type', 'text/plain; version=0.0.4; charset=utf-8');
    return options.metrics.expose();
  });

  return app;
}

/** Public projection of a task row (explicit field list; nothing internal leaks). */
function isHtmlRequest(req: FastifyRequest): boolean {
  const accept = req.headers.accept ?? '';
  return accept.includes('text/html');
}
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
