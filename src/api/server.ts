import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type { Store, TaskRow } from '../db/store.js';
import { isTaskStatus } from '../domain/task.js';
import {
  collectResourceInventory,
  type CollectResourcesOptions,
  type ResourceInventory,
} from '../pi/resources.js';
import type { OllamaProbeResult } from '../pi/ollama.js';
import type { IngestService, TaskOperations } from '../ingest/service.js';
import { MAX_ATTACHMENTS_PER_MESSAGE, type MediaStore } from '../media/store.js';
import { verifyPassword } from './auth/password.js';
import { DispatchError, type NativeDispatch } from '../ingest/native-dispatch.js';
import { registerApprovalRoutes } from './routes/approvals.js';
import {
  dispatchApprovedSshProbe,
  registerSshDiagnosticsRoutes,
} from './routes/ssh-diagnostics.js';
import { registerPiProfileRoutes } from './routes/pi-profile.js';
import type { NativeEngine } from '../pi/native-engine.js';
import { registerNativeSessionRoutes } from './routes/native-sessions.js';
import { registerNativeStreamRoutes } from './routes/native-stream.js';
import { registerNativeResourceRoutes } from './routes/native-resources.js';
import { registerNativeMemoryRoutes, type MemoryRecord } from './routes/native-memory.js';
import { registerNativeDialogRoutes, type DialogRequest } from './routes/native-dialogs.js';
import { registerNativeFileRoutes } from './routes/native-files.js';
import { registerNativeMediaRoutes } from './routes/native-media.js';
import { registerNativeTerminalRoutes } from './routes/native-terminals.js';
import { registerNativeGitRoutes } from './routes/native-git.js';
import { registerNativeActionRoutes } from './routes/native-actions.js';
import { registerOpsRoutes } from './routes/ops.js';
import type { OwnershipFence, ProfileOwnership } from '../sessions/profile-ownership.js';

const disabledFence: OwnershipFence = {
  acquire: () => false,
  release: () => false,
  current: () => null,
};
import {
  clearSessionCookieHeader,
  csrfTokenFor,
  issueSession,
  parseCookie,
  SESSION_COOKIE,
  sessionCookieHeader,
  validateSession,
} from './auth/session-auth.js';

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

export interface ServiceStatus {
  readonly database: 'ok' | 'error';
  readonly pi: 'running' | 'stopped';
}

export interface ApiServerOptions {
  readonly store: Store;
  readonly metrics: MetricsRegistry;
  readonly logger: Logger;
  readonly token?: string;
  readonly serviceStatus: () => ServiceStatus;
  readonly startedAtMs: number;
  /** Extra hostnames accepted in the Host header (default: loopback only). */
  readonly allowedHosts?: readonly string[];
  /** Built frontend directory (dist/web). When present, served same-origin. */
  readonly webRoot?: string;
  /** Native resource allowlists (task 05.4). */
  readonly allowedModels?: readonly string[];
  readonly allowedEndpoints?: readonly string[];
  readonly skills?: readonly { name: string; description: string }[];
  /** Worker/profile resource inventory provider (04.9e7c). */
  readonly resourceProvider?: () => readonly Record<string, unknown>[];
  /** Native engine for worker-backed session routes (09.0c1). */
  readonly nativeEngine?: NativeEngine;
  /** SSH diagnostics (09.0b); disabled unless native mode with a fence. */
  readonly sshDiagnostics?: { enabled: boolean; currentEpoch: () => number };
  /** Live ownership/active-run recheck before SSH dispatch (09.1a3). */
  readonly sshDispatchGuard?: () => boolean;
  /** Native memory provider (task 05.6); defaults to an empty store. */
  readonly memoryProvider?: () =>
    | {
        list(): MemoryRecord[] | Promise<MemoryRecord[]>;
        search(query: string): MemoryRecord[] | Promise<MemoryRecord[]>;
        recall(id: string): MemoryRecord | null | Promise<MemoryRecord | null>;
        update(id: string, text: string): MemoryRecord | Promise<MemoryRecord>;
      }
    | Promise<{
        list(): MemoryRecord[] | Promise<MemoryRecord[]>;
        search(query: string): MemoryRecord[] | Promise<MemoryRecord[]>;
        recall(id: string): MemoryRecord | null | Promise<MemoryRecord | null>;
        update(id: string, text: string): MemoryRecord | Promise<MemoryRecord>;
      }>;
  /** Ops diagnostics/maintenance providers (task 07.5). */
  readonly diagnosticsProvider?: () => {
    httpProbe(url: string): Promise<{ ok: boolean; status: number | null; ms: number }>;
    logTail(name: string): { name: string; lines: readonly string[] };
  };
  readonly maintenanceProvider?: () => {
    perform(target: string, action: string): { ok: boolean; reason?: string };
  };
  /** Native action approval/apply hooks (task 06.5). */
  readonly nativeActionApprove?: (action: string, detail: string) => boolean;
  readonly nativeActionApply?: (action: string, detail: string) => void;
  /** Native git provider (task 06.4). */
  readonly gitProvider?: () => {
    status(repo: string): Promise<string>;
    diff(repo: string): Promise<string>;
    branches(repo: string): Promise<string>;
    checkout(repo: string, branch: string): Promise<string>;
    addWorktree(repo: string, path: string, branch: string): Promise<string>;
    removeWorktree(repo: string, path: string): Promise<string>;
  };
  /** Native terminal provider (task 06.3). */
  readonly terminalProvider?: () => {
    open(id: string, cwd: string): void | Promise<void>;
    input(id: string, data: string): void | Promise<void>;
    resize(id: string, cols: number, rows: number): void | Promise<void>;
    close(id: string): boolean | Promise<boolean>;
    active(): readonly string[] | Promise<readonly string[]>;
    output(id: string, after?: number): unknown;
  };
  /** Native media provider (task 06.2). */
  readonly mediaProvider?: () => {
    stage(
      taskId: string,
      data: Buffer,
    ):
      | { id: string; taskId: string; mimeType: string; sizeBytes: number; sha256: string }
      | Promise<{
          id: string;
          taskId: string;
          mimeType: string;
          sizeBytes: number;
          sha256: string;
        }>;
    read(
      taskId: string,
      id: string,
    ): { mimeType: string; data: Buffer } | Promise<{ mimeType: string; data: Buffer }>;
  };
  /** Native file provider (task 06.1). */
  readonly fileProvider?: () => {
    rootHandles():
      | readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
      | Promise<
          readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
        >;
    list(
      handle: string,
    ):
      | readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
      | Promise<
          readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
        >;
    read(
      handle: string,
    ):
      | { handle: string; content: string; sizeBytes: number }
      | Promise<{ handle: string; content: string; sizeBytes: number }>;
    write(handle: string, content: string): void | Promise<void>;
    readBytes(
      handle: string,
    ):
      | { handle: string; bytes: Buffer; sizeBytes: number }
      | Promise<{ handle: string; bytes: Buffer; sizeBytes: number }>;
    writeBytes(handle: string, bytes: Buffer, opts?: { overwrite?: boolean }): void | Promise<void>;
    create(
      parentHandle: string,
      name: string,
      bytes: Buffer,
      opts?: { overwrite?: boolean },
    ): { handle: string; name: string } | Promise<{ handle: string; name: string }>;
    move(fromHandle: string, toHandle: string): void | Promise<void>;
    remove(handle: string): void | Promise<void>;
  };
  /** Native dialog provider (task 05.7). */
  readonly dialogProvider?: () => {
    pendingList(): readonly DialogRequest[];
    answer(id: string, epoch: number, answer: unknown): { ok: boolean; reason?: string };
    abortAll(reason?: string): number;
  };
  /** Native session dispatch (task 05.2). */
  readonly nativeDispatch?: NativeDispatch;
  /** Directory of native session files for message counts (05.1). */
  readonly nativeSessionDir?: string;
  /** Profile ownership fence + live-access flag (04.8). */
  readonly profileOwnership?: {
    fence: OwnershipFence;
    liveEnabled: boolean;
    journalFile?: string;
    ownership?: ProfileOwnership;
    shutdownTimeoutMs?: number;
  };
  /** Runner (bridge) status provider for /v1/runner/status (03.6). */
  readonly runnerStatus?: () => { connected: boolean; synthetic: boolean };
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
  /** v2 browser auth (task 02.2). Absent = legacy bearer/loopback mode. */
  readonly auth?: {
    readonly sessionSecret: string;
    readonly idleTtlMs: number;
    readonly absoluteTtlMs: number;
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
  // File handles are base64url(path) + '.' + 64-char HMAC (101+
  // chars); the find-my-way default maxParamLength is 100.
  const app = Fastify({ logger: false, maxParamLength: 512 });

  // Raw-byte upload transport for POST /v1/attachments (Phase 10): no
  // multipart plugin dependency — the body is the file bytes, the
  // filename travels in the x-filename header.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  );

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    // Native HTTP is published on loopback only. The optional second
    // listener authenticates Caddy at the TLS handshake before routing.
    // Docker Desktop can replace the original peer with its VM gateway.
    if (!options.token) return;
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

  const secureCookies = process.env['NODE_ENV'] === 'production';

  /** v2 browser-session guard: cookie session + CSRF on mutations. */
  const requireSessionAuth = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const auth = options.auth;
    if (!auth) return;
    const path = req.url.split('?')[0] ?? req.url;
    // Login and status are reachable without a session; login checks
    // Origin itself, status reports unauthenticated honestly.
    if (path === '/v1/auth/login' || path === '/v1/auth/status') return;
    const session = validateSession(
      options.store,
      parseCookie(req.headers.cookie, SESSION_COOKIE),
      auth.sessionSecret,
      auth.idleTtlMs,
    );
    if (!session) {
      await reply.code(401).send({
        error: { code: 'unauthorized', message: 'browser session required' },
      });
      return;
    }
    const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (mutating && req.headers['x-csrf-token'] !== session.csrfToken) {
      await reply.code(403).send({
        error: { code: 'csrf', message: 'missing or invalid CSRF token' },
      });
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
      // style-src 'unsafe-inline' is required by the React UI's inline
      // style props; no inline scripts are served.
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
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
      if (options.auth) {
        await requireSessionAuth(req, reply);
      } else {
        await requireAuth(req, reply);
      }
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    const code = (err as { code?: unknown }).code;
    // A bodyless request declared as JSON is a client error, not
    // a server failure: report 400 so callers can fix the header
    // instead of seeing a misleading 500.
    if (code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
      void reply.code(400).send({
        error: { code: 'invalid_body', message: 'request body is missing or invalid JSON' },
      });
      return;
    }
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
    appVersion: process.env['ARGUS_APP_VERSION'] ?? '0.1.0',
    piVersion: process.env['ARGUS_PI_VERSION'] ?? null,
  }));

  // Runner status (task 03.6). Only present when a runner
  // status provider is wired (synthetic bridge path); offline
  // runners report a clean disconnected state, never an error.
  if (options.runnerStatus) {
    app.get('/v1/runner/status', () => options.runnerStatus?.());
  }

  // Approval decisions (task 04.5).
  registerApprovalRoutes(app, {
    store: options.store,
    onApproved: (row) => dispatchApprovedSshProbe(options.store, row, options.sshDispatchGuard),
  });
  registerSshDiagnosticsRoutes(app, {
    store: options.store,
    enabled: options.sshDiagnostics?.enabled ?? false,
    currentEpoch: options.sshDiagnostics?.currentEpoch ?? (() => 0),
  });

  // Profile ownership (task 04.8): live access disabled by
  // default; state is always reported.
  registerPiProfileRoutes(app, {
    store: options.store,
    fence: options.profileOwnership?.fence ?? disabledFence,
    liveEnabled: options.profileOwnership?.liveEnabled ?? false,
    journalFile: options.profileOwnership?.journalFile,
    ownership: options.profileOwnership?.ownership,
    shutdownTimeoutMs: options.profileOwnership?.shutdownTimeoutMs,
  });

  // Native session mapping (task 05.1).
  registerNativeSessionRoutes(app, {
    store: options.store,
    sessionDir: options.nativeSessionDir,
    engine: options.nativeEngine,
  });
  registerNativeStreamRoutes(app, { store: options.store });
  registerNativeResourceRoutes(app, {
    allowedModels: options.allowedModels ?? [],
    allowedEndpoints: options.allowedEndpoints ?? [],
    ...(options.nativeEngine
      ? {
          modelCatalogProvider: () => options.nativeEngine!.listModelCatalog(),
          modelProvider: () => options.nativeEngine!.listModels(),
          resourceProviderAsync: () => options.nativeEngine!.listResources(),
          setEnabledModelsProvider: (patterns: string[]) =>
            options.nativeEngine!.setEnabledModels(patterns),
        }
      : {}),
    skills: options.skills ?? [],
    resourceProvider: options.resourceProvider,
  });
  registerNativeMemoryRoutes(app, {
    provider:
      options.memoryProvider ??
      (() => ({
        list: () => [],
        search: () => [],
        recall: () => null,
        update: () => {
          throw new Error('memory provider not configured');
        },
      })),
  });
  registerNativeDialogRoutes(app, {
    provider:
      options.dialogProvider ??
      (() => ({
        pendingList: () => [],
        answer: () => ({ ok: false, reason: 'no dialog provider configured' }),
        abortAll: () => 0,
      })),
  });
  registerNativeFileRoutes(app, {
    provider:
      options.fileProvider ??
      (() => {
        throw new Error('file provider not configured');
      }),
  });
  registerNativeMediaRoutes(app, {
    provider:
      options.mediaProvider ??
      (() => {
        throw new Error('media provider not configured');
      }),
  });
  registerNativeTerminalRoutes(app, {
    provider:
      options.terminalProvider ??
      (() => {
        throw new Error('terminal provider not configured');
      }),
  });
  registerNativeGitRoutes(app, {
    provider:
      options.gitProvider ??
      (() => {
        throw new Error('git provider not configured');
      }),
  });
  registerNativeActionRoutes(app, {
    allowedModels: options.allowedModels ?? [],
    approve: options.nativeActionApprove ?? (() => false),
    apply: options.nativeActionApply,
  });
  registerOpsRoutes(app, {
    diagnostics:
      options.diagnosticsProvider ??
      (() => {
        throw new Error('diagnostics provider not configured');
      }),
    maintenance:
      options.maintenanceProvider ??
      (() => {
        throw new Error('maintenance provider not configured');
      }),
  });

  // --- v2 browser auth (task 02.2) ------------------------------------------------
  // Only registered in v2 mode; legacy deployments never expose login.
  if (options.auth) {
    const loginAttempts = new Map<string, { count: number; windowStart: number }>();
    const loginSchema = z.object({ password: z.string().min(1).max(1024) });

    app.post('/v1/auth/login', async (req, reply) => {
      const auth = options.auth;
      if (!auth)
        return reply.code(404).send({ error: { code: 'not_found', message: 'auth disabled' } });
      // Login origin check: a cross-origin form POST must not be able
      // to log in (or plant a session) from another site.
      const origin = req.headers.origin;
      if (origin) {
        let originHost = '';
        try {
          originHost = new URL(origin).hostname.toLowerCase();
        } catch {
          originHost = '';
        }
        if (!allowedHosts.has(originHost)) {
          return reply
            .code(403)
            .send({ error: { code: 'forbidden_origin', message: 'origin not allowed' } });
        }
      }
      const key = req.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const window = loginAttempts.get(key) ?? { count: 0, windowStart: now };
      if (now - window.windowStart > 60_000) {
        window.count = 0;
        window.windowStart = now;
      }
      window.count += 1;
      loginAttempts.set(key, window);
      if (window.count > 5) {
        options.store.recordAuthAudit('login_rate_limited');
        return reply
          .code(429)
          .send({ error: { code: 'rate_limited', message: 'too many login attempts' } });
      }
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: { code: 'invalid_body', message: 'password required' } });
      }
      const stored = options.store.getOwnerCredentialHash();
      if (!stored || !verifyPassword(parsed.data.password, stored)) {
        options.store.recordAuthAudit('login_failed', 'reason:bad_password');
        return reply
          .code(401)
          .send({ error: { code: 'unauthorized', message: 'invalid credentials' } });
      }
      const { token, sessionId } = issueSession(options.store, auth.idleTtlMs, auth.absoluteTtlMs);
      options.store.recordAuthAudit('login_succeeded');
      reply.header('Set-Cookie', sessionCookieHeader(token, secureCookies));
      return { ok: true, csrfToken: csrfTokenFor(auth.sessionSecret, sessionId) };
    });

    app.get('/v1/auth/status', (req) => {
      const auth = options.auth;
      if (!auth) return { mode: 'legacy' as const, authenticated: false };
      const session = validateSession(
        options.store,
        parseCookie(req.headers.cookie, SESSION_COOKIE),
        auth.sessionSecret,
        auth.idleTtlMs,
      );
      return session
        ? { mode: 'v2' as const, authenticated: true, csrfToken: session.csrfToken }
        : { mode: 'v2' as const, authenticated: false };
    });

    app.post('/v1/auth/logout', async (req, reply) => {
      const auth = options.auth;
      if (!auth) {
        return reply.code(404).send({ error: { code: 'not_found', message: 'auth disabled' } });
      }
      const session = validateSession(
        options.store,
        parseCookie(req.headers.cookie, SESSION_COOKIE),
        auth.sessionSecret,
        auth.idleTtlMs,
      );
      if (session) options.store.revokeBrowserSession(session.id);
      options.store.recordAuthAudit('logout');
      reply.header('Set-Cookie', clearSessionCookieHeader(secureCookies));
      return { ok: true };
    });
  }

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
      /** Native session binding (task 05.2); routes via NativeDispatch. */
      nativeSessionRef: z.string().min(1).max(200).optional(),
      model: z.string().min(1).max(200).optional(),
      provider: z.string().min(1).max(200).optional(),
      thinking: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
      idempotencyKey: z.string().min(1).max(200).optional(),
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
    // Resolve uploaded attachment ids to stored refs; unknown
    // or missing ids fail the request before any task is created.
    // Shared by the native and legacy dispatch paths.
    const resolveAttachments = ():
      { id: string; filename: string; mimeType: string; sizeBytes: number }[] | undefined => {
      if (!parsed.data.attachmentIds?.length) return undefined;
      if (!options.mediaStore) return undefined; // caller maps to 503
      const resolved: { id: string; filename: string; mimeType: string; sizeBytes: number }[] = [];
      for (const id of parsed.data.attachmentIds) {
        const row = options.store.getAttachment(id);
        const read = row ? options.mediaStore.read(id) : null;
        if (!row || !read) {
          throw new Error(`unknown_attachment:${id}`);
        }
        resolved.push({
          id: row.id,
          filename: row.filename,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
        });
      }
      return resolved;
    };
    let attachments: ReturnType<typeof resolveAttachments>;
    try {
      attachments = resolveAttachments();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('unknown_attachment:')) {
        return reply.code(400).send({
          error: {
            code: 'unknown_attachment',
            message: `attachment ${error.message.slice(18)} not found`,
          },
        });
      }
      throw error;
    }
    if (parsed.data.attachmentIds?.length && !options.mediaStore) {
      return reply.code(503).send(webIngestUnavailable());
    }
    // Native dispatch (task 05.2): bind the turn to a mapped
    // native session with idempotency; 1.x path is untouched
    // when no nativeSessionRef is supplied.
    if (parsed.data.nativeSessionRef) {
      if (!options.nativeDispatch) return reply.code(503).send(webIngestUnavailable());
      // An image-only turn is valid: attachments carry the
      // request and the prompt stays empty (no invented text).
      if (!parsed.data.prompt && !parsed.data.attachmentIds?.length) {
        return reply.code(400).send({
          error: {
            code: 'invalid_body',
            message: 'prompt or attachmentIds is required for native dispatch',
          },
        });
      }
      try {
        const result = await options.nativeDispatch.submit({
          nativeSessionRef: parsed.data.nativeSessionRef,
          prompt: parsed.data.prompt ?? '',
          idempotencyKey: parsed.data.idempotencyKey,
          model: parsed.data.model,
          provider: parsed.data.provider,
          thinking: parsed.data.thinking,
          conversationId: parsed.data.conversationId,
          ...(attachments ? { attachments } : {}),
        });
        return reply.code(result.idempotent ? 200 : 201).send(result);
      } catch (error) {
        if (error instanceof DispatchError) {
          const code =
            error.status === 409
              ? 'idempotency_conflict'
              : error.status === 404
                ? 'not_found'
                : 'dispatch_rejected';
          return reply.code(error.status).send({ error: { code, message: error.message } });
        }
        throw error;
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
      // Metadata row first: task submission resolves ids through
      // the store, so an upload without a row is unusable.
      // Re-uploading identical bytes reuses the unbound row.
      if (!options.store.getUnboundAttachment(stored.id)) {
        options.store.createAttachment({
          id: stored.id,
          messageId: null,
          taskId: null,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          source: 'web',
        });
      }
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

  app.get('/v1/dashboard', () => {
    const overview = options.store.getOverview();
    const nativeSessions = options.store.countNativeSessions();
    const pendingApprovals = options.store.countPendingApprovals();
    return {
      runner: options.runnerStatus
        ? options.runnerStatus()
        : { connected: false, synthetic: false },
      overview,
      nativeSessions,
      pendingApprovals,
      sourceAttribution: {
        native: overview.recentTasks.filter((task) => task.pi_session_id).length,
        legacy: overview.recentTasks.filter((task) => !task.pi_session_id).length,
      },
    };
  });

  app.get('/v1/overview', async () => {
    const stats = options.store.getOverview();
    const checks = options.serviceStatus();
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

  app.get('/v1/approvals', (req) => {
    if ((req.query as { status?: string }).status === 'pending') {
      const session = (req.query as { session?: string }).session;
      // Session-scoped reads take the browser's opaque ref and
      // resolve it server-side to the native Pi session id that
      // bridge submit payloads and task pi_session_id values
      // carry. Unknown or archived refs match nothing: an
      // approval must never surface over the wrong conversation.
      // The unfiltered list is kept for counts and diagnostics.
      let items;
      if (!session) {
        items = options.store.listPendingApprovals();
      } else {
        const row = options.store.getNativeSessionByRef(session);
        items =
          row && !row.archived_at
            ? options.store.listPendingApprovalsForSession(row.native_id)
            : [];
      }
      return { items, total: items.length, limit: items.length, offset: 0 };
    }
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
          `event: snapshot\ndata: ${JSON.stringify({ at: new Date().toISOString(), checks: options.serviceStatus(), tasks_by_status: stats.tasksByStatus, active_task_ids: options.store.listActiveTasks().map((t) => t.id) })}\n\n`,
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
    provider: task.provider,
    thinking_level: task.thinking_level,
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
