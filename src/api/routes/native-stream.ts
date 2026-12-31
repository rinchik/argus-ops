import type { FastifyInstance } from 'fastify';
import type { Store } from '../../db/store.js';
import { pollEvents, pollTransientEvents } from '../../bridge/events.js';

export interface NativeStreamOptions {
  readonly store: Store;
  readonly pollMs?: number;
}

/**
 * Cursor-replay native session stream (task 05.3).
 * Sends an initial snapshot, then polls the bridge event
 * journal for cursors above `after`. A cursor jump emits a
 * `gap` frame before the newer events so clients can
 * reconcile instead of silently missing work.
 */
export function registerNativeStreamRoutes(
  app: FastifyInstance,
  options: NativeStreamOptions,
): void {
  app.get('/v1/native-sessions/:ref/stream', async (req, reply) => {
    const { ref } = req.params as { ref: string };
    const session = options.store.getNativeSessionByRef(ref);
    if (!session) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'native session not found' } });
    }
    const query = req.query as { run?: string; task?: string; after?: string };
    let cursor = Number(query.after ?? '0');
    if (!Number.isInteger(cursor) || cursor < 0) cursor = 0;
    // EventSource resends the last seen id as Last-Event-ID on
    // reconnect; resume from it so a dropped connection does not
    // replay (and duplicate) an already-delivered run.
    if (query.after === undefined) {
      const lastEventId = Number(req.headers['last-event-id']);
      if (Number.isInteger(lastEventId) && lastEventId > cursor) cursor = lastEventId;
    }
    // Pinned binding: `?task=` resolves to that task's own run
    // once the bridge command exists (queue time waits); `?run=`
    // is checked against this ref immediately. Unpinned streams
    // attach to the session's latest submit run as soon as one
    // exists, so a first prompt on a new session streams instead
    // of deadlocking on a run that cannot exist before submission.
    const pinned = Boolean(query.task || query.run);
    let runId = query.run ?? '';
    if (query.task) {
      const task = options.store.getTask(query.task);
      if (!task || task.pi_session_id !== session.native_id) {
        return reply.code(403).send({
          error: { code: 'task_session_mismatch', message: 'task does not belong to session' },
        });
      }
    }
    if (runId) {
      const bound = options.store.listBridgeCommandsForRun(runId).some((command) => {
        try {
          const payload = JSON.parse(command.payload_json) as { sessionId?: unknown };
          return payload.sessionId === session.native_id;
        } catch {
          return false;
        }
      });
      if (!bound) {
        return reply.code(403).send({
          error: { code: 'run_session_mismatch', message: 'run does not belong to session' },
        });
      }
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const write = (event: string, data: unknown, id?: number): void => {
      raw.write(
        `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`,
      );
    };
    let closed = false;
    let settled = false;
    write('snapshot', {
      ref,
      busy: session.busy,
      after: cursor,
      runId: runId || null,
      taskId: query.task ?? null,
    });
    const poll = (): void => {
      if (closed) return;
      try {
        if (query.task && !runId) {
          // Queued before bridge assignment: wait, never
          // attach to another run.
          runId = options.store.submitRunForTask(query.task) ?? '';
          if (!runId) return;
          if (query.after === undefined && Number(req.headers['last-event-id']) > cursor)
            cursor = Number(req.headers['last-event-id']);
        } else if (!pinned) {
          // An idle session must not replay its last finished run:
          // history already shows it, and replaying deltas into a
          // fresh streaming state was the refresh crash. Only
          // attach the run bound to the *active task* for this
          // session (refresh mid-turn) — never the session's
          // latest run, which may be a previous turn. While the
          // active task is queued and unassigned, wait.
          const active = options.store.activeNativeTask(ref);
          if (!active) return;
          const bound = options.store.submitRunForTask(active.id);
          if (!bound) return;
          if (bound !== runId) {
            runId = bound;
            cursor = 0;
            settled = false;
          }
        } else if (!runId) {
          return;
        }
        const { events } = pollEvents(options.store, runId, cursor);
        // Merge transient (thinking) events, which never reach
        // the durable journal, by cursor; transient wins.
        const byCursor = new Map<number, (typeof events)[number]>();
        for (const event of events) byCursor.set(event.cursor, event);
        for (const event of pollTransientEvents(runId, cursor)) byCursor.set(event.cursor, event);
        const merged = [...byCursor.values()].sort((a, b) => a.cursor - b.cursor);
        for (const event of merged) {
          if (event.cursor > cursor + 1) write('gap', { from: cursor, to: event.cursor });
          const parsedPayload: unknown = JSON.parse(event.payload_json);
          if (event.type === 'run.done' || event.type === 'run.error') settled = true;
          write(
            'event',
            {
              cursor: event.cursor,
              runId,
              type: event.type,
              payload: parsedPayload,
            },
            event.cursor,
          );
          cursor = event.cursor;
        }
      } catch {
        closed = true;
        raw.end();
      }
    };
    const timer = setInterval(poll, options.pollMs ?? 250);
    timer.unref?.();
    req.raw.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
    return reply;
  });
}
