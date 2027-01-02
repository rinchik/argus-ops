import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { TaskError } from '../../core/errors.js';
import { FileSessionManager } from '../../sessions/file-registry.js';
import { refForNativeId } from '../../sessions/native-refs.js';
import type { NativeEngine } from '../../pi/native-engine.js';

const createSchema = z.object({
  projectScope: z.string().min(1).max(500).optional(),
  title: z.string().min(1).max(200).optional(),
});

const renameSchema = z.object({ title: z.string().min(1).max(200) });

/**
 * Native session mapping API (task 05.1). Clients only ever
 * see opaque refs; native ids and file paths stay server-side.
 * With a NativeEngine (09.0c1) session existence, creation,
 * and listing come from typed worker discovery via the relay —
 * the control plane never reads or mutates session files.
 * The filesystem manager remains only as a legacy fallback
 * when no engine is wired.
 */
export function registerNativeSessionRoutes(
  app: FastifyInstance,
  options: { store: Store; sessionDir?: string; engine?: NativeEngine },
): void {
  const files =
    options.sessionDir && !options.engine ? new FileSessionManager(options.sessionDir) : null;
  let discovered: Awaited<ReturnType<NativeEngine['discoverSessions']>> | null = null;
  // A session created seconds ago may legitimately have no
  // file yet (Pi flushes on the first turn). Only older
  // absent rows are reported as missing, never as archived.
  const UNFLUSHED_GRACE_MS = 10 * 60 * 1000;
  const isUnflushed = (row: { created_at: string }): boolean => {
    const created = Date.parse(row.created_at);
    return Number.isFinite(created) && Date.now() - created < UNFLUSHED_GRACE_MS;
  };
  // Legacy fallback only: a preserved archived file in the dir.
  const readdirArchived = (dir: string, nativeId: string): boolean => {
    try {
      return readdirSync(dir).some((name) => name.startsWith(`${nativeId}.jsonl.archived-`));
    } catch {
      return false;
    }
  };

  const refreshDiscovered = async (): Promise<boolean> => {
    if (!options.engine) return false;
    try {
      discovered = await options.engine.discoverSessions();
      discoveredAt = Date.now();
      return true;
    } catch {
      return false;
    }
  };

  // History pages (including busy-poll page loads) must not
  // re-run full worker discovery per page: reuse the last
  // successful discovery for a few seconds. List/reconcile
  // paths keep calling refreshDiscovered directly.
  const DISCOVERY_CACHE_MS = 5_000;
  let discoveredAt = 0;
  const refreshDiscoveredCached = async (): Promise<boolean> => {
    if (discovered && Date.now() - discoveredAt < DISCOVERY_CACHE_MS) return true;
    return refreshDiscovered();
  };

  const reconcile = async (): Promise<void> => {
    if (options.engine) {
      // Only a successful discovery may reconcile: a transient
      // worker failure must never be read as deletion/archive.
      if (!(await refreshDiscovered())) return;
      for (const summary of discovered ?? []) {
        if (!options.store.getNativeSessionByNativeId(summary.id)) {
          options.store.upsertNativeSession({
            nativeId: summary.id,
            ref: refForNativeId(summary.id),
          });
        }
      }
      // Previously archived sessions (worker file renamed before
      // the durable marker existed) are confirmed by the
      // archived file itself, not by absence from discovery.
      for (const archivedId of discovered?.archivedIds ?? []) {
        const row = options.store.getNativeSessionByNativeId(archivedId);
        if (row && !row.archived_at) options.store.markNativeSessionArchived(row.ref);
      }
      return;
    }
    if (!files) return;
    for (const summary of files.list()) {
      if (!options.store.getNativeSessionByNativeId(summary.id)) {
        options.store.upsertNativeSession({
          nativeId: summary.id,
          ref: refForNativeId(summary.id),
        });
      }
    }
  };

  const view = (
    row: ReturnType<Store['getNativeSessionByRef']> & object,
  ): Record<string, unknown> => {
    const match =
      (discovered ?? []).find((summary) => summary.id === row.native_id) ??
      files?.list().find((summary) => summary.id === row.native_id);
    const discoveredRow = (discovered ?? []).find((summary) => summary.id === row.native_id) as
      { cwd?: string; updatedAt?: string; title?: string } | undefined;
    const present = Boolean(match);
    const status = row.archived_at
      ? 'archived'
      : present
        ? 'active'
        : isUnflushed(row)
          ? 'unflushed'
          : 'missing';
    return {
      ref: row.ref,
      status,
      title: row.title ?? discoveredRow?.title ?? null,
      projectScope: row.project_scope,
      cwd: discoveredRow?.cwd ?? null,
      parentRef: row.parent_native_id ? refForNativeId(row.parent_native_id) : null,
      busy: row.busy === 1,
      messageCount: match?.messageCount ?? null,
      createdAt: row.created_at,
      updatedAt: discoveredRow?.updatedAt ?? row.updated_at,
    };
  };

  app.get('/v1/native-sessions', async (req, reply) => {
    await reconcile();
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

  /** Bounded content search over all worker-visible native
   *  sessions (P.4e). Matches map to refs via the catalog;
   *  unknown session ids are omitted, not guessed. */
  app.get('/v1/native-sessions/search', async (req, reply) => {
    const query = new URL(req.url, 'http://localhost').searchParams.get('q') ?? '';
    if (query.trim().length < 2) {
      return reply.code(400).send({ error: { code: 'invalid_query', message: 'q is required' } });
    }
    if (!options.engine) {
      return reply
        .code(503)
        .send({ error: { code: 'sessions_unavailable', message: 'search needs the worker' } });
    }
    try {
      const matches = await options.engine.searchHistory(query);
      const byNativeId = new Map(
        options.store.listAllNativeSessions().map((r) => [r.native_id, r]),
      );
      const results = matches.flatMap((match) => {
        const row = byNativeId.get(match.sessionId);
        if (!row) return [];
        return [
          {
            ref: row.ref,
            sessionId: match.sessionId,
            entryId: match.entryId,
            role: match.role,
            snippet: match.snippet,
            ...(match.timestamp ? { timestamp: match.timestamp } : {}),
          },
        ];
      });
      return { results };
    } catch (error) {
      return reply.code(502).send({
        error: {
          code: 'search_failed',
          message: error instanceof Error ? error.message : 'search failed',
        },
      });
    }
  });

  app.get('/v1/native-sessions/:ref', async (req, reply) => {
    // Reconcile discovery first so a valid session that has not
    // yet been mapped (or is beyond the list page) resolves
    // directly instead of looking absent.
    await reconcile();
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (row.archived_at)
      return reply
        .code(404)
        .send({ error: { code: 'session_archived', message: 'session has been archived' } });
    return view(row);
  });

  app.get('/v1/native-sessions/:ref/active-run', (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row || row.archived_at) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    return { runId: options.store.latestSubmitRunForSession(row.native_id), busy: row.busy === 1 };
  });

  /** Authoritative busy state from queued/running tasks.
   *  A history read must never be used as an idle signal. */
  app.get('/v1/native-sessions/:ref/active-task', (req, reply) => {
    const ref = (req.params as { ref: string }).ref;
    const row = options.store.getNativeSessionByRef(ref);
    if (!row || row.archived_at) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    const task = options.store.activeNativeTask(ref);
    const queued = options.store.queuedNativeTasks(ref);
    return {
      busy: task !== null,
      queued: queued.map((q) => ({ id: q.id, status: q.status, prompt: q.prompt })),
      task: task
        ? {
            id: task.id,
            status: task.status,
            model: task.model,
            provider: task.provider,
            thinkingLevel: task.thinking_level,
            piSessionId: task.pi_session_id,
          }
        : null,
    };
  });

  app.get('/v1/native-sessions/:ref/history', async (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    if (row.archived_at) {
      return reply
        .code(404)
        .send({ error: { code: 'session_archived', message: 'session has been archived' } });
    }
    if (options.engine) await refreshDiscoveredCached();
    const match =
      (discovered ?? []).find((summary) => summary.id === row.native_id) ??
      files?.list().find((summary) => summary.id === row.native_id);
    if (options.engine) {
      const query = new URL(req.url, 'http://localhost').searchParams;
      const limit = Number.parseInt(query.get('limit') ?? '100', 10);
      const before = query.get('before') ?? undefined;
      const leafId = query.get('leafId') ?? undefined;
      const history = await options.engine
        .sessionHistory(row.native_id, {
          ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
          ...(before ? { before } : {}),
          ...(leafId ? { leafId } : {}),
        })
        .catch((error) => {
          // sessionHistory returns null only for a genuinely
          // missing file; timeouts/rejections must not be
          // reported as a misleading 404 (CHAT_CORE_REPAIR C.1).
          if (error instanceof TaskError && error.code === 'command_timeout') {
            return reply.code(504).send({
              error: {
                code: 'history_timeout',
                message: 'worker history request timed out; retry or start a new chat',
              },
            });
          }
          return reply.code(502).send({
            error: {
              code: 'history_failed',
              message: error instanceof Error ? error.message : 'history request failed',
            },
          });
        });
      if (reply.sent) return;
      if (history) {
        return {
          ref: row.ref,
          sessionId: history['sessionId'] ?? row.native_id,
          cwd: history['cwd'] ?? null,
          leafId: history['leafId'] ?? null,
          ...(Array.isArray(history['treeEntries']) ? { treeEntries: history['treeEntries'] } : {}),
          entries: history['entries'] ?? [],
          hasMore: history['hasMore'] ?? false,
          messageCount: match?.messageCount ?? null,
          usage: 'unknown',
          source: 'native',
          updatedAt: row.updated_at,
        };
      }
      return reply.code(404).send({
        error: {
          code: 'session_file_missing',
          message:
            'session file not found in the Pi profile; this session cannot be resumed — start a new chat',
        },
      });
    }
    // Usage is reported only when actually measured; otherwise
    // it is labeled unknown and never merged into Argus totals.
    return {
      ref: row.ref,
      title: row.title,
      messageCount: match?.messageCount ?? null,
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

  app.post('/v1/native-sessions', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'bad create body' } });
    }
    if (options.engine) {
      let nativeId: string;
      try {
        nativeId = await options.engine.createSession(parsed.data.projectScope);
      } catch {
        return reply.code(503).send({
          error: { code: 'sessions_unavailable', message: 'worker session creation failed' },
        });
      }
      const row = options.store.upsertNativeSession({
        nativeId,
        ref: refForNativeId(nativeId),
        title: parsed.data.title,
        projectScope: parsed.data.projectScope,
      });
      // The new session must view as present, not missing:
      // refresh discovery instead of serving the stale cache.
      await refreshDiscovered();
      return reply.code(201).send(view(row));
    }
    if (!files || !options.sessionDir) {
      return reply.code(503).send({
        error: { code: 'sessions_unavailable', message: 'session directory is not configured' },
      });
    }
    const created = files.create();
    const row = options.store.upsertNativeSession({
      nativeId: created.id,
      ref: refForNativeId(created.id),
      title: parsed.data.title,
      projectScope: parsed.data.projectScope,
    });
    return reply.code(201).send(view(row));
  });

  app.post('/v1/native-sessions/:ref/resume', async (req, reply) => {
    const ref = (req.params as { ref: string }).ref;
    const row = options.store.getNativeSessionByRef(ref);
    if (!row || row.archived_at)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    // Unknown resume fails: the session must exist in worker
    // discovery (or the legacy file registry); never silently
    // start a new one.
    if (options.engine) {
      if (!(await refreshDiscovered()) || !(discovered ?? []).some((s) => s.id === row.native_id)) {
        return reply.code(404).send({
          error: { code: 'session_file_missing', message: 'session not found in worker' },
        });
      }
    } else if (files && !files.list().some((summary) => summary.id === row.native_id)) {
      return reply
        .code(404)
        .send({ error: { code: 'session_file_missing', message: 'session file not found' } });
    }
    if (options.store.activeNativeTask(ref)) {
      return reply
        .code(409)
        .send({ error: { code: 'session_busy', message: 'session has an active turn' } });
    }
    options.store.setNativeSessionBusy(row.ref, true);
    return { ok: true, ref: row.ref };
  });

  app.post('/v1/native-sessions/:ref/fork', async (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row || row.archived_at)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (options.engine) {
      // Worker-backed fork: copies the source session file
      // in the authoritative session directory.
      const parsed = z
        .object({
          entryId: z.string().min(1).max(256).optional(),
          includeEntry: z.boolean().optional(),
          clone: z.boolean().optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: 'invalid_body', message: 'bad fork body' } });
      }
      const includeEntry = parsed.data.includeEntry ?? parsed.data.clone ?? false;
      let nativeId: string;
      try {
        nativeId = await options.engine.forkSession(
          row.native_id,
          parsed.data.entryId,
          includeEntry,
        );
      } catch {
        return reply.code(503).send({
          error: { code: 'sessions_unavailable', message: 'worker fork failed' },
        });
      }
      const forked = options.store.upsertNativeSession({
        nativeId,
        ref: refForNativeId(nativeId),
        title: row.title ? `${row.title} (fork)` : null,
        projectScope: row.project_scope,
        parentNativeId: row.native_id,
      });
      await refreshDiscovered();
      return reply.code(201).send(view(forked));
    }
    if (!files || !options.sessionDir) {
      return reply.code(503).send({
        error: { code: 'sessions_unavailable', message: 'session directory is not configured' },
      });
    }
    const source = files.list().find((summary) => summary.id === row.native_id);
    if (!source) {
      return reply.code(404).send({
        error: { code: 'session_file_missing', message: 'source session file not found' },
      });
    }
    const forkId = randomUUID();
    const forkFile = join(options.sessionDir, `${forkId}.jsonl`);
    const rewritten = readFileSync(source.file, 'utf8').replace(
      /("type"\s*:\s*"session"[^}]*"id"\s*:\s*")[^"]+(")/,
      `$1${forkId}$2`,
    );
    writeFileSync(forkFile, rewritten);
    const forked = options.store.upsertNativeSession({
      nativeId: forkId,
      ref: refForNativeId(forkId),
      title: row.title ? `${row.title} (fork)` : null,
      projectScope: row.project_scope,
      parentNativeId: row.native_id,
    });
    return reply.code(201).send(view(forked));
  });

  app.post('/v1/native-sessions/:ref/command', async (req, reply) => {
    const row = options.store.getNativeSessionByRef((req.params as { ref: string }).ref);
    if (!row || row.archived_at)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (!options.engine) {
      return reply.code(503).send({
        error: { code: 'sessions_unavailable', message: 'session commands need the worker' },
      });
    }
    const parsed = z.object({ command: z.record(z.string(), z.unknown()) }).safeParse(req.body);
    if (!parsed.success || typeof parsed.data.command['type'] !== 'string') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'command object with type is required' } });
    }
    try {
      const result = await options.engine.sessionCommand(row.native_id, parsed.data.command);
      return { ok: true, ref: row.ref, result };
    } catch (error) {
      return reply.code(502).send({
        error: {
          code: 'command_failed',
          message: error instanceof Error ? error.message : 'session command failed',
        },
      });
    }
  });

  /** Persist a name in the native Pi session first (P.4c);
   *  the Argus projection updates only after native success. */
  async function renameNative(
    ref: string,
    title: string,
  ): Promise<'ok' | 'not_found' | 'native_failed'> {
    const row = options.store.getNativeSessionByRef(ref);
    if (!row || row.archived_at) return 'not_found';
    if (options.engine) {
      try {
        await options.engine.sessionCommand(row.native_id, {
          type: 'set_session_name',
          name: title,
        });
      } catch {
        return 'native_failed';
      }
    }
    return options.store.renameNativeSession(ref, title) ? 'ok' : 'not_found';
  }

  /** Archive the native session file (preserved, restorable
   *  in the worker). Argus history/metrics rows are kept.
   *  The confirm dialog in the sidebar is the explicit
   *  owner approval for this exact action. */
  app.delete('/v1/native-sessions/:ref', async (req, reply) => {
    const ref = (req.params as { ref: string }).ref;
    const row = options.store.getNativeSessionByRef(ref);
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    }
    // Idempotent: already-archived is success, not an error,
    // and never re-asks the worker (whose file is already gone).
    if (row.archived_at) {
      return { ok: true, ref, archived: true, alreadyArchived: true };
    }
    // Never archive a session with live work: a queued/running
    // task would race the rename. Busy is derived from active
    // tasks (the sticky resume flag is reconciled, never
    // trusted on its own, or a resumed session could never
    // be archived again).
    if (options.store.activeNativeTask(ref)) {
      return reply
        .code(409)
        .send({ error: { code: 'session_busy', message: 'session has an active turn' } });
    }
    if (row.busy === 1) options.store.setNativeSessionBusy(ref, false);
    if (!options.engine) {
      // Legacy file fallback: rename in place, same preserved
      // semantics as the worker archive.
      const source = files?.list().find((summary) => summary.id === row.native_id);
      if (!source) {
        const dir = options.sessionDir ?? '';
        const already = existsSync(dir) && readdirArchived(dir, row.native_id);
        if (already) {
          options.store.markNativeSessionArchived(ref);
          return { ok: true, ref, archived: true, alreadyArchived: true };
        }
        return reply.code(404).send({
          error: { code: 'session_file_missing', message: 'native session file not found' },
        });
      }
      renameSync(source.file, `${source.file}.archived-${Date.now()}`);
      options.store.markNativeSessionArchived(ref);
      return { ok: true, ref, archived: true };
    }
    let result: Awaited<ReturnType<NativeEngine['archiveSession']>>;
    try {
      result = await options.engine.archiveSession(row.native_id);
    } catch (error) {
      // A missing file with no preserved archive is genuinely
      // missing — not an archive failure and not an archive.
      if (error instanceof TaskError && error.code === 'session_not_found') {
        return reply.code(404).send({
          error: { code: 'session_file_missing', message: 'native session file not found' },
        });
      }
      if (
        error instanceof TaskError &&
        error.code === 'command_rejected' &&
        /active/.test(error.message)
      ) {
        return reply
          .code(409)
          .send({ error: { code: 'session_busy', message: 'session is active in the worker' } });
      }
      return reply.code(502).send({
        error: {
          code: 'native_archive_failed',
          message: error instanceof Error ? error.message : 'native archive failed',
        },
      });
    }
    if (!result.archived) {
      return reply.code(404).send({
        error: { code: 'session_file_missing', message: 'native session file not found' },
      });
    }
    options.store.markNativeSessionArchived(ref);
    // Drop the cached discovery so the next read cannot
    // resurrect this row from a stale snapshot.
    discovered = null;
    return {
      ok: true,
      ref,
      archived: true,
      ...(result.alreadyArchived ? { alreadyArchived: true } : {}),
    };
  });

  app.post('/v1/native-sessions/:ref/rename', async (req, reply) => {
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'title is required' } });
    }
    const ref = (req.params as { ref: string }).ref;
    const outcome = await renameNative(ref, parsed.data.title);
    if (outcome === 'not_found')
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (outcome === 'native_failed')
      return reply
        .code(502)
        .send({ error: { code: 'native_rename_failed', message: 'native session rename failed' } });
    return { ok: true, ref };
  });

  const titleModelSchema = z.object({ model: z.string().min(1).max(512) });

  app.get('/v1/native-sessions/title-model', () => {
    return { model: options.store.getPreference('titleModel') };
  });

  app.post('/v1/native-sessions/title-model', async (req, reply) => {
    const parsed = titleModelSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'model is required' } });
    }
    if (options.engine) {
      const catalog = await options.engine.listModelCatalog();
      // Exact ID first (IDs may contain `/`); legacy
      // provider/id split only when no exact entry exists.
      const exact = catalog.models.filter((m) => m.id === parsed.data.model);
      const ok =
        exact.length === 1 ||
        (() => {
          const slash = parsed.data.model.indexOf('/');
          return (
            slash > 0 &&
            catalog.models.some(
              (m) =>
                m.provider === parsed.data.model.slice(0, slash) &&
                m.id === parsed.data.model.slice(slash + 1),
            )
          );
        })();
      if (!ok) {
        return reply.code(403).send({
          error: { code: 'model_denied', message: 'title model is not a local profile model' },
        });
      }
    }
    options.store.setPreference('titleModel', parsed.data.model);
    return { ok: true, model: parsed.data.model };
  });

  app.post('/v1/native-sessions/:ref/generate-title', async (req, reply) => {
    const parsed = z
      .object({
        model: z.string().min(1).max(512).optional(),
        /** Title the client saw when it clicked; a different
         *  stored title at completion means a manual rename
         *  landed during generation and must not be overwritten. */
        baseTitle: z.string().max(200).nullable().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'bad generate-title body' } });
    }
    const ref = (req.params as { ref: string }).ref;
    const row = options.store.getNativeSessionByRef(ref);
    if (!row || row.archived_at)
      return reply.code(404).send({ error: { code: 'not_found', message: 'session not found' } });
    if (!options.engine) {
      return reply.code(503).send({
        error: { code: 'sessions_unavailable', message: 'native engine is not configured' },
      });
    }
    // One click, one title call on the normal path. An explicit
    // request model or a stored owner override is honoured; a
    // stale override (no longer in the local catalog) falls
    // back to automatic selection instead of a 428 picker.
    const storedTitleModel = options.store.getPreference('titleModel');
    const requested =
      parsed.data.model ||
      (storedTitleModel && storedTitleModel !== 'auto' ? storedTitleModel : undefined);
    let generated: { title: string; model: string; provider?: string };
    try {
      generated = await options.engine.generateTitle(row.native_id, requested ?? undefined);
    } catch (error) {
      if (
        requested &&
        error instanceof Error &&
        /not in the local profile catalog|not a local profile model/.test(error.message)
      ) {
        if (!parsed.data.model) options.store.setPreference('titleModel', 'auto');
        try {
          generated = await options.engine.generateTitle(row.native_id);
        } catch {
          return reply.code(502).send({
            error: { code: 'title_generation_failed', message: 'title generation failed' },
          });
        }
      } else {
        return reply.code(502).send({
          error: { code: 'title_generation_failed', message: 'title generation failed' },
        });
      }
    }
    const current = options.store.getNativeSessionByRef(ref);
    if (
      parsed.data.baseTitle !== undefined &&
      current?.title != null &&
      parsed.data.baseTitle != null &&
      current.title !== parsed.data.baseTitle
    ) {
      return { ok: true, ref, title: current.title, model: generated.model, skipped: true };
    }
    const outcome = await renameNative(ref, generated.title);
    if (outcome !== 'ok') {
      return reply
        .code(502)
        .send({ error: { code: 'native_rename_failed', message: 'native session rename failed' } });
    }
    return { ok: true, ref, title: generated.title, model: generated.model };
  });
}
