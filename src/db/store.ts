import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TaskStatus } from '../domain/task.js';

/**
 * Data-access layer.
 *
 * The single writer for all persistent state. Every mutation that touches
 * more than one table runs in a transaction. Stored records are the permanent
 * history; they are never confused with active model context (see
 * src/sessions/manager.ts).
 */

export interface ConversationRow {
  id: string;
  source: string;
  channel_id: string;
  guild_id: string | null;
  title: string | null;
  created_at: string;
  last_activity_at: string;
}

export interface TaskRow {
  id: string;
  conversation_id: string;
  source: string;
  status: TaskStatus;
  prompt: string;
  result: string | null;
  error: string | null;
  pi_session_id: string | null;
  model: string | null;
  follow_up_count: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
}

export interface ExecutionRow {
  id: string;
  task_id: string;
  pi_session_id: string | null;
  model: string | null;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  error: string | null;
}

export interface ExecutionEventRow {
  id: number;
  execution_id: string;
  seq: number;
  event_type: string;
  payload: string;
  created_at: string;
}

export interface MessageRow {
  id: number;
  conversation_id: string;
  task_id: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
}

export interface ApprovalRow {
  id: string;
  task_id: string | null;
  action: string;
  status: 'pending' | 'approved' | 'denied';
  details: string | null;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export interface Page<T> {
  readonly items: T[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface ListTasksFilter {
  status?: TaskStatus;
  conversationId?: string;
  limit?: number;
  offset?: number;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const clampLimit = (limit: number | undefined): number => Math.min(Math.max(limit ?? 50, 1), 200);

export class Store {
  constructor(
    private readonly db: Database.Database,
    readonly fts5: boolean,
  ) {}

  close(): void {
    this.db.close();
  }

  /** Cheap liveness probe used by the readiness endpoint. */
  ping(): boolean {
    try {
      this.db.prepare('SELECT 1 AS ok').get();
      return true;
    } catch {
      return false;
    }
  }

  // --- conversations -------------------------------------------------------

  createConversation(input: {
    source: string;
    channelId: string;
    guildId: string | null;
  }): ConversationRow {
    const now = new Date().toISOString();
    const row: ConversationRow = {
      id: randomUUID(),
      source: input.source,
      channel_id: input.channelId,
      guild_id: input.guildId,
      title: null,
      created_at: now,
      last_activity_at: now,
    };
    this.db
      .prepare(
        `INSERT INTO conversations (id, source, channel_id, guild_id, title, created_at, last_activity_at)
         VALUES (@id, @source, @channelId, @guildId, @title, @createdAt, @lastActivityAt)`,
      )
      .run({
        id: row.id,
        source: row.source,
        channelId: row.channel_id,
        guildId: row.guild_id,
        title: row.title,
        createdAt: row.created_at,
        lastActivityAt: row.last_activity_at,
      });
    return row;
  }

  getConversation(id: string): ConversationRow | null {
    return (
      (this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConversationRow) ??
      null
    );
  }

  findConversation(source: string, channelId: string): ConversationRow | null {
    return (
      (this.db
        .prepare(
          'SELECT * FROM conversations WHERE source = ? AND channel_id = ? ORDER BY created_at ASC LIMIT 1',
        )
        .get(source, channelId) as ConversationRow) ?? null
    );
  }

  touchConversation(id: string): void {
    this.db
      .prepare('UPDATE conversations SET last_activity_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  listConversations(limit?: number, offset = 0): Page<ConversationRow> {
    const total = (
      this.db.prepare('SELECT COUNT(*) AS c FROM conversations').get() as { c: number }
    ).c;
    const items = this.db
      .prepare('SELECT * FROM conversations ORDER BY last_activity_at DESC LIMIT ? OFFSET ?')
      .all(clampLimit(limit), offset) as ConversationRow[];
    return { items, total, limit: clampLimit(limit), offset };
  }

  // --- tasks -----------------------------------------------------------------

  createTask(input: { conversationId: string; source: string; prompt: string }): TaskRow {
    const now = new Date().toISOString();
    const row: TaskRow = {
      id: randomUUID(),
      conversation_id: input.conversationId,
      source: input.source,
      status: 'queued',
      prompt: input.prompt,
      result: null,
      error: null,
      pi_session_id: null,
      model: null,
      follow_up_count: 0,
      created_at: now,
      started_at: null,
      finished_at: null,
      duration_ms: null,
      input_tokens: null,
      output_tokens: null,
      cache_read_tokens: null,
      cache_write_tokens: null,
    };
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO tasks (id, conversation_id, source, status, prompt, created_at, follow_up_count)
           VALUES (@id, @conversationId, @source, @status, @prompt, @createdAt, 0)`,
        )
        .run({
          id: row.id,
          conversationId: row.conversation_id,
          source: row.source,
          status: row.status,
          prompt: row.prompt,
          createdAt: row.created_at,
        });
      this.recordStatusTransition(row.id, null, 'queued', 'task accepted');
      this.touchConversation(row.conversation_id);
    })();
    return row;
  }

  getTask(id: string): TaskRow | null {
    return (this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow) ?? null;
  }

  listTasks(filter: ListTasksFilter = {}): Page<TaskRow> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      conditions.push('status = ?');
      params.push(filter.status);
    }
    if (filter.conversationId) {
      conditions.push('conversation_id = ?');
      params.push(filter.conversationId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM tasks ${where}`).get(...params) as { c: number }
    ).c;
    const limit = clampLimit(filter.limit);
    const items = this.db
      .prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, filter.offset ?? 0) as TaskRow[];
    return { items, total, limit, offset: filter.offset ?? 0 };
  }

  listActiveTasks(): TaskRow[] {
    return this.db
      .prepare("SELECT * FROM tasks WHERE status IN ('queued','running') ORDER BY created_at ASC")
      .all() as TaskRow[];
  }

  /** Atomic status transition with history recording. Returns false if the task is missing. */
  transitionTask(
    taskId: string,
    to: TaskStatus,
    patch: Partial<
      Pick<
        TaskRow,
        | 'result'
        | 'error'
        | 'pi_session_id'
        | 'model'
        | 'started_at'
        | 'finished_at'
        | 'duration_ms'
        | 'input_tokens'
        | 'output_tokens'
        | 'cache_read_tokens'
        | 'cache_write_tokens'
      >
    > & {
      reason?: string;
    } = {},
  ): boolean {
    const task = this.getTask(taskId);
    if (!task) return false;
    const reason = patch.reason ?? null;
    this.db.transaction(() => {
      const sets: string[] = ['status = ?'];
      const values: unknown[] = [to];
      for (const column of [
        'result',
        'error',
        'pi_session_id',
        'model',
        'started_at',
        'finished_at',
        'duration_ms',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
      ] as const) {
        if (column in patch) {
          sets.push(`${column} = ?`);
          values.push(patch[column]);
        }
      }
      values.push(taskId);
      this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      this.recordStatusTransition(taskId, task.status, to, reason);
    })();
    return true;
  }

  incrementFollowUpCount(taskId: string): void {
    this.db
      .prepare('UPDATE tasks SET follow_up_count = follow_up_count + 1 WHERE id = ?')
      .run(taskId);
  }

  recordStatusTransition(
    taskId: string,
    from: TaskStatus | null,
    to: TaskStatus,
    reason: string | null,
  ): void {
    this.db
      .prepare(
        'INSERT INTO task_status_history (task_id, from_status, to_status, reason, at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(taskId, from, to, reason, new Date().toISOString());
  }

  listStatusHistory(
    taskId: string,
  ): { from_status: string | null; to_status: string; reason: string | null; at: string }[] {
    return this.db
      .prepare(
        'SELECT from_status, to_status, reason, at FROM task_status_history WHERE task_id = ? ORDER BY id ASC',
      )
      .all(taskId) as {
      from_status: string | null;
      to_status: string;
      reason: string | null;
      at: string;
    }[];
  }

  /**
   * Startup recovery: tasks left 'running' by a previous process instance are
   * marked interrupted. Queued tasks are re-queued (they never started), but
   * nothing is ever automatically replayed beyond that.
   */
  recoverAfterRestart(): { interrupted: string[]; requeued: string[] } {
    const running = this.db.prepare("SELECT id FROM tasks WHERE status = 'running'").all() as {
      id: string;
    }[];
    const queued = this.db.prepare("SELECT id FROM tasks WHERE status = 'queued'").all() as {
      id: string;
    }[];
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const { id } of running) {
        this.db
          .prepare(
            "UPDATE tasks SET status = 'interrupted', finished_at = ?, error = ? WHERE id = ?",
          )
          .run(now, 'application restarted while task was running; not replayed automatically', id);
        this.recordStatusTransition(id, 'running', 'interrupted', 'application restart recovery');
      }
      for (const { id } of queued) {
        this.recordStatusTransition(id, 'queued', 'queued', 'application restart; task re-queued');
      }
    })();
    return {
      interrupted: running.map((row) => row.id),
      requeued: queued.map((row) => row.id),
    };
  }

  // --- executions --------------------------------------------------------------

  createExecution(
    taskId: string,
    input: { piSessionId: string | null; model: string | null },
  ): ExecutionRow {
    const row: ExecutionRow = {
      id: randomUUID(),
      task_id: taskId,
      pi_session_id: input.piSessionId,
      model: input.model,
      status: 'running',
      started_at: new Date().toISOString(),
      finished_at: null,
      duration_ms: null,
      input_tokens: null,
      output_tokens: null,
      cache_read_tokens: null,
      cache_write_tokens: null,
      error: null,
    };
    this.db
      .prepare(
        `INSERT INTO executions (id, task_id, pi_session_id, model, status, started_at)
         VALUES (@id, @taskId, @piSessionId, @model, @status, @startedAt)`,
      )
      .run({
        id: row.id,
        taskId: row.task_id,
        piSessionId: row.pi_session_id,
        model: row.model,
        status: row.status,
        startedAt: row.started_at,
      });
    return row;
  }

  finishExecution(
    executionId: string,
    status: ExecutionRow['status'],
    input: { durationMs: number; usage?: TokenUsage; error?: string | null },
  ): void {
    this.db
      .prepare(
        `UPDATE executions SET status = ?, finished_at = ?, duration_ms = ?, input_tokens = ?, output_tokens = ?,
                cache_read_tokens = ?, cache_write_tokens = ?, error = ?
         WHERE id = ?`,
      )
      .run(
        status,
        new Date().toISOString(),
        input.durationMs,
        input.usage?.input ?? null,
        input.usage?.output ?? null,
        input.usage?.cacheRead ?? null,
        input.usage?.cacheWrite ?? null,
        input.error ?? null,
        executionId,
      );
  }

  getExecution(id: string): ExecutionRow | null {
    return (
      (this.db.prepare('SELECT * FROM executions WHERE id = ?').get(id) as ExecutionRow) ?? null
    );
  }

  listExecutions(taskId: string): ExecutionRow[] {
    return this.db
      .prepare('SELECT * FROM executions WHERE task_id = ? ORDER BY started_at ASC')
      .all(taskId) as ExecutionRow[];
  }

  // --- execution events -----------------------------------------------------------

  /** Incrementally persist one structured event. Sequence numbers are per execution. */
  appendExecutionEvent(
    executionId: string,
    eventType: string,
    payload: unknown,
  ): ExecutionEventRow {
    const seqRow = this.db
      .prepare(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM execution_events WHERE execution_id = ?',
      )
      .get(executionId) as { next: number };
    const row: ExecutionEventRow = {
      id: 0,
      execution_id: executionId,
      seq: seqRow.next,
      event_type: eventType,
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload ?? null),
      created_at: new Date().toISOString(),
    };
    const result = this.db
      .prepare(
        'INSERT INTO execution_events (execution_id, seq, event_type, payload, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(row.execution_id, row.seq, row.event_type, row.payload, row.created_at);
    return { ...row, id: Number(result.lastInsertRowid) };
  }

  listExecutionEvents(
    executionId: string,
    opts: { limit?: number; offset?: number; afterSeq?: number } = {},
  ): Page<ExecutionEventRow> {
    const limit = clampLimit(opts.limit);
    const offset = opts.offset ?? 0;
    const conditions = ['execution_id = ?'];
    const params: unknown[] = [executionId];
    if (opts.afterSeq !== undefined) {
      conditions.push('seq > ?');
      params.push(opts.afterSeq);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM execution_events ${where}`).get(...params) as {
        c: number;
      }
    ).c;
    const items = this.db
      .prepare(`SELECT * FROM execution_events ${where} ORDER BY seq ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as ExecutionEventRow[];
    return { items, total, limit, offset };
  }

  // --- messages ---------------------------------------------------------------------

  appendMessage(input: {
    conversationId: string;
    taskId: string | null;
    role: MessageRow['role'];
    content: string;
  }): MessageRow {
    const result = this.db
      .prepare(
        'INSERT INTO messages (conversation_id, task_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(input.conversationId, input.taskId, input.role, input.content, new Date().toISOString());
    this.touchConversation(input.conversationId);
    return {
      id: Number(result.lastInsertRowid),
      conversation_id: input.conversationId,
      task_id: input.taskId,
      role: input.role,
      content: input.content,
      created_at: new Date().toISOString(),
    };
  }

  listMessages(
    conversationId: string,
    opts: { limit?: number; offset?: number; q?: string } = {},
  ): Page<MessageRow> {
    const limit = clampLimit(opts.limit);
    const offset = opts.offset ?? 0;
    if (opts.q && this.fts5) {
      const match = buildFtsQuery(opts.q);
      const total = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM messages_fts JOIN messages ON messages.id = messages_fts.rowid
             WHERE messages.conversation_id = ? AND messages_fts MATCH ?`,
          )
          .get(conversationId, match) as { c: number }
      ).c;
      const items = this.db
        .prepare(
          `SELECT messages.* FROM messages_fts
           JOIN messages ON messages.id = messages_fts.rowid
           WHERE messages.conversation_id = ? AND messages_fts MATCH ?
           ORDER BY messages.id DESC LIMIT ? OFFSET ?`,
        )
        .all(conversationId, match, limit, offset) as MessageRow[];
      return { items, total, limit, offset };
    }
    // FTS unavailable or no query: plain listing (or best-effort LIKE fallback).
    if (opts.q) {
      const like = `%${opts.q.replaceAll('%', '\\%')}%`;
      const total = (
        this.db
          .prepare(
            'SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ? AND content LIKE ?',
          )
          .get(conversationId, like) as { c: number }
      ).c;
      const items = this.db
        .prepare(
          'SELECT * FROM messages WHERE conversation_id = ? AND content LIKE ? ORDER BY id DESC LIMIT ? OFFSET ?',
        )
        .all(conversationId, like, limit, offset) as MessageRow[];
      return { items, total, limit, offset };
    }
    const total = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?')
        .get(conversationId) as {
        c: number;
      }
    ).c;
    const items = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(conversationId, limit, offset) as MessageRow[];
    return { items, total, limit, offset };
  }

  // --- approvals ----------------------------------------------------------------------

  createApproval(input: {
    taskId: string | null;
    action: string;
    details?: string | null;
  }): ApprovalRow {
    const row: ApprovalRow = {
      id: randomUUID(),
      task_id: input.taskId,
      action: input.action,
      status: 'pending',
      details: input.details ?? null,
      requested_at: new Date().toISOString(),
      decided_at: null,
      decided_by: null,
    };
    this.db
      .prepare(
        'INSERT INTO approvals (id, task_id, action, status, details, requested_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(row.id, row.task_id, row.action, row.status, row.details, row.requested_at);
    return row;
  }

  decideApproval(approvalId: string, decision: 'approved' | 'denied', decidedBy: string): boolean {
    const result = this.db
      .prepare(
        "UPDATE approvals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'",
      )
      .run(decision, new Date().toISOString(), decidedBy, approvalId);
    return result.changes > 0;
  }

  listApprovals(taskId: string): ApprovalRow[] {
    return this.db
      .prepare('SELECT * FROM approvals WHERE task_id = ? ORDER BY requested_at ASC')
      .all(taskId) as ApprovalRow[];
  }
}

/**
 * Build a safe FTS5 MATCH expression: every term becomes a quoted phrase so
 * user input can never inject FTS5 syntax.
 */
export function buildFtsQuery(query: string): string {
  return query
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(' ');
}
