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
  provider: string | null;
  thinking_level: string | null;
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

export type MessageDirection = 'inbound' | 'outbound';
/**
 * Why a message row exists. 'task' = user prompt bound to a task;
 * 'command' = control-command inbound or its reply; 'ack'/'progress'/
 * 'result'/'error' = task-lifecycle notifications; 'denied' reserved
 * for redacted denial audit rows (D2=b, not recorded by default).
 */
export type MessageKind =
  'task' | 'command' | 'ack' | 'result' | 'error' | 'progress' | 'denied' | 'system';

export interface MessageRow {
  id: number;
  conversation_id: string;
  task_id: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
  direction: MessageDirection | null;
  kind: MessageKind | null;
  sender_id: string | null;
  sender_display_name: string | null;
  external_message_id: string | null;
  /** Sender-side timestamp; distinct from created_at (persisted time). */
  sent_at: string | null;
}

export interface AttachmentRow {
  id: string;
  /** Null for an uploaded row not yet bound to a task. */
  message_id: number | null;
  task_id: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  source: string;
  created_at: string;
}

export interface ApprovalRow {
  id: string;
  task_id: string | null;
  action: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  details: string | null;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
  // 2.0 grant fields (task 04.5); NULL for historical rows.
  action_digest: string | null;
  epoch: number | null;
  run_id: string | null;
  expires_at: string | null;
  consumed_at: string | null;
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
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ExecutionSummaryRow extends ExecutionRow {
  readonly conversation_id: string;
  readonly prompt: string;
  readonly source: string;
}

export interface ListExecutionsFilter {
  status?: ExecutionRow['status'];
  model?: string;
  taskId?: string;
  conversationId?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface AuditFilter {
  kind?: 'transition' | 'tool' | 'execution' | 'model' | 'approval';
  eventType?: string;
  status?: string;
  model?: string;
  taskId?: string;
  conversationId?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface AuditEntry {
  readonly kind: string;
  /** 'tool' = actual tool execution; 'model' = model-generated content;
   *  'system' = lifecycle/approval records; 'user' = user input. */
  readonly origin: 'tool' | 'model' | 'system' | 'user';
  readonly event_type: string;
  readonly at: string;
  readonly task_id: string | null;
  readonly execution_id: string | null;
  readonly conversation_id: string | null;
  readonly model: string | null;
  readonly status: string | null;
  readonly payload: unknown;
}

export interface ConversationSummaryRow extends ConversationRow {
  readonly task_count: number;
  readonly message_count: number;
}

export interface BrowserSessionRow {
  id: string;
  token_hash: string;
  created_at: string;
  last_seen_at: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
}

export type BridgeIdentityRole = 'bridge-client' | 'execution-client' | 'execution-server';

export interface BridgeIdentityRow {
  fingerprint: string;
  role: BridgeIdentityRole;
  label: string;
  worker_id: string | null;
  epoch: number;
  created_at: string;
  revoked_at: string | null;
}

export interface NativeSessionRow {
  id: number;
  native_id: string;
  ref: string;
  title: string | null;
  project_scope: string | null;
  parent_native_id: string | null;
  busy: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface ProfileOwnershipRow {
  id: number;
  state: 'released' | 'browser' | 'cli' | 'uncertain';
  epoch: number;
  nonce_hash: string | null;
  owner: string | null;
  updated_at: string;
}

export interface BridgeCommandRow {
  id: string;
  run_id: string;
  op: string;
  payload_digest: string;
  payload_json: string;
  epoch: number;
  status: 'pending' | 'claimed' | 'started' | 'done' | 'expired';
  claimed_by: string | null;
  created_at: string;
  expires_at: string;
  acked_at: string | null;
  completed_at: string | null;
  response_digest: string | null;
  response_body: string | null;
  error: string | null;
}

export interface BridgeEventRow {
  id: number;
  run_id: string;
  cursor: number;
  type: string;
  payload_json: string;
  digest: string;
  epoch: number;
  created_at: string;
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

  /** Cheap database health probe for the overview. */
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

  /**
   * Searchable conversation browser: optional full-text (FTS5 or LIKE)
   * query over message content and a last-activity date range. Purely
   * historical — browsing never touches model context.
   */
  searchConversations(
    opts: {
      limit?: number;
      offset?: number;
      q?: string;
      from?: string;
      to?: string;
    } = {},
  ): Page<ConversationSummaryRow> {
    const limit = clampLimit(opts.limit);
    const offset = opts.offset ?? 0;
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.from) {
      conditions.push('c.last_activity_at >= ?');
      params.push(opts.from);
    }
    if (opts.to) {
      conditions.push('c.last_activity_at <= ?');
      params.push(opts.to);
    }
    const baseWhere = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const select = `SELECT c.*, (SELECT COUNT(*) FROM tasks t WHERE t.conversation_id = c.id) AS task_count,
      (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count`;
    let total: number;
    let items: ConversationSummaryRow[];
    if (opts.q && opts.q.trim()) {
      // Match conversations containing at least one matching message.
      let matchIds: string[];
      if (this.fts5) {
        const rows = this.db
          .prepare(
            `SELECT DISTINCT messages.conversation_id AS id FROM messages_fts
           JOIN messages ON messages.id = messages_fts.rowid WHERE messages_fts MATCH ?`,
          )
          .all(buildFtsQuery(opts.q)) as { id: string }[];
        matchIds = rows.map((r) => r.id);
      } else {
        const like = `%${opts.q.replaceAll('%', '\\%')}%`;
        const rows = this.db
          .prepare('SELECT DISTINCT conversation_id AS id FROM messages WHERE content LIKE ?')
          .all(like) as { id: string }[];
        matchIds = rows.map((r) => r.id);
      }
      if (matchIds.length === 0) return { items: [], total: 0, limit, offset };
      const placeholders = matchIds.map(() => '?').join(', ');
      total = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM conversations c ${baseWhere ? baseWhere + ' AND' : 'WHERE'} c.id IN (${placeholders})`,
          )
          .get(...params, ...matchIds) as { c: number }
      ).c;
      items = this.db
        .prepare(
          `${select} FROM conversations c ${baseWhere ? baseWhere + ' AND' : 'WHERE'} c.id IN (${placeholders}) ORDER BY c.last_activity_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, ...matchIds, limit, offset) as ConversationSummaryRow[];
    } else {
      total = (
        this.db
          .prepare(`SELECT COUNT(*) AS c FROM conversations c ${baseWhere}`)
          .get(...params) as { c: number }
      ).c;
      items = this.db
        .prepare(
          `${select} FROM conversations c ${baseWhere} ORDER BY c.last_activity_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset) as ConversationSummaryRow[];
    }
    return { items, total, limit, offset };
  }

  // --- tasks -----------------------------------------------------------------

  createTask(input: {
    conversationId: string;
    source: string;
    prompt: string;
    piSessionId?: string | null;
    model?: string | null;
    provider?: string | null;
    thinkingLevel?: string | null;
  }): TaskRow {
    const now = new Date().toISOString();
    const row: TaskRow = {
      id: randomUUID(),
      conversation_id: input.conversationId,
      source: input.source,
      status: 'queued',
      prompt: input.prompt,
      result: null,
      error: null,
      pi_session_id: input.piSessionId ?? null,
      model: input.model ?? null,
      provider: input.provider ?? null,
      thinking_level: input.thinkingLevel ?? null,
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
          `INSERT INTO tasks (id, conversation_id, source, status, prompt, pi_session_id, model, provider, thinking_level, created_at, follow_up_count)
           VALUES (@id, @conversationId, @source, @status, @prompt, @piSessionId, @model, @provider, @thinkingLevel, @createdAt, 0)`,
        )
        .run({
          id: row.id,
          conversationId: row.conversation_id,
          source: row.source,
          status: row.status,
          prompt: row.prompt,
          piSessionId: row.pi_session_id,
          model: row.model,
          provider: row.provider,
          thinkingLevel: row.thinking_level,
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
    if (filter.q) {
      conditions.push('prompt LIKE ?');
      params.push(`%${filter.q.replaceAll('%', '\\%')}%`);
    }
    if (filter.from) {
      conditions.push('created_at >= ?');
      params.push(filter.from);
    }
    if (filter.to) {
      conditions.push('created_at <= ?');
      params.push(filter.to);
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
    opts: { limit?: number; offset?: number; afterSeq?: number; eventType?: string } = {},
  ): Page<ExecutionEventRow> {
    const limit = clampLimit(opts.limit);
    const offset = opts.offset ?? 0;
    const conditions = ['execution_id = ?'];
    const params: unknown[] = [executionId];
    if (opts.afterSeq !== undefined) {
      conditions.push('seq > ?');
      params.push(opts.afterSeq);
    }
    if (opts.eventType) {
      conditions.push('event_type = ?');
      params.push(opts.eventType);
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
    direction?: MessageDirection;
    kind?: MessageKind;
    senderId?: string | null;
    senderDisplayName?: string | null;
    externalMessageId?: string | null;
    sentAt?: string | null;
  }): MessageRow {
    const now = new Date().toISOString();
    // Defaults keep existing TaskManager call sites attributed by role;
    // adapters pass explicit direction/kind/sender for commands and replies.
    const direction: MessageDirection =
      input.direction ?? (input.role === 'user' ? 'inbound' : 'outbound');
    const kind: MessageKind =
      input.kind ??
      (input.role === 'user' ? 'task' : input.role === 'assistant' ? 'result' : 'system');
    const result = this.db
      .prepare(
        `INSERT INTO messages (conversation_id, task_id, role, content, created_at,
         direction, kind, sender_id, sender_display_name, external_message_id, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.conversationId,
        input.taskId,
        input.role,
        input.content,
        now,
        direction,
        kind,
        input.senderId ?? null,
        input.senderDisplayName ?? null,
        input.externalMessageId ?? null,
        input.sentAt ?? null,
      );
    this.touchConversation(input.conversationId);
    return {
      id: Number(result.lastInsertRowid),
      conversation_id: input.conversationId,
      task_id: input.taskId,
      role: input.role,
      content: input.content,
      created_at: now,
      direction,
      kind,
      sender_id: input.senderId ?? null,
      sender_display_name: input.senderDisplayName ?? null,
      external_message_id: input.externalMessageId ?? null,
      sent_at: input.sentAt ?? null,
    };
  }

  listMessages(
    conversationId: string,
    opts: {
      limit?: number;
      offset?: number;
      q?: string;
      from?: string;
      to?: string;
      kind?: MessageKind;
      direction?: MessageDirection;
    } = {},
  ): Page<MessageRow> {
    const limit = clampLimit(opts.limit);
    const offset = opts.offset ?? 0;
    const dateWhere = [opts.from ? 'created_at >= ?' : null, opts.to ? 'created_at <= ?' : null]
      .filter(Boolean)
      .join(' AND ');
    const dateParams: unknown[] = [];
    if (opts.from) dateParams.push(opts.from);
    if (opts.to) dateParams.push(opts.to);
    const attrWhere = [opts.kind ? 'kind = ?' : null, opts.direction ? 'direction = ?' : null]
      .filter(Boolean)
      .join(' AND ');
    const attrParams: unknown[] = [];
    if (opts.kind) attrParams.push(opts.kind);
    if (opts.direction) attrParams.push(opts.direction);
    if (opts.q && this.fts5 && !dateWhere) {
      const match = buildFtsQuery(opts.q);
      const attrSql = attrWhere
        ? ` AND ${attrWhere
            .split(' AND ')
            .map((w) => `messages.${w}`)
            .join(' AND ')}`
        : '';
      const total = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM messages_fts JOIN messages ON messages.id = messages_fts.rowid
             WHERE messages.conversation_id = ? AND messages_fts MATCH ?${attrSql}`,
          )
          .get(conversationId, match, ...attrParams) as { c: number }
      ).c;
      const items = this.db
        .prepare(
          `SELECT messages.* FROM messages_fts
           JOIN messages ON messages.id = messages_fts.rowid
           WHERE messages.conversation_id = ? AND messages_fts MATCH ?${attrSql}
           ORDER BY messages.id DESC LIMIT ? OFFSET ?`,
        )
        .all(conversationId, match, ...attrParams, limit, offset) as MessageRow[];
      return { items, total, limit, offset };
    }
    // FTS unavailable, no query, or date filtering (FTS path has no date
    // support): plain listing (or best-effort LIKE fallback).
    if (opts.q) {
      const like = `%${opts.q.replaceAll('%', '\\%')}%`;
      const extra = [dateWhere, attrWhere]
        .filter(Boolean)
        .map((w) => ` AND ${w}`)
        .join('');
      const total = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ? AND content LIKE ?${extra}`,
          )
          .get(conversationId, like, ...dateParams, ...attrParams) as { c: number }
      ).c;
      const items = this.db
        .prepare(
          `SELECT * FROM messages WHERE conversation_id = ? AND content LIKE ?${extra} ORDER BY id DESC LIMIT ? OFFSET ?`,
        )
        .all(conversationId, like, ...dateParams, ...attrParams, limit, offset) as MessageRow[];
      return { items, total, limit, offset };
    }
    const extra = [dateWhere, attrWhere]
      .filter(Boolean)
      .map((w) => ` AND ${w}`)
      .join('');
    const total = (
      this.db
        .prepare(`SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?${extra}`)
        .get(conversationId, ...dateParams, ...attrParams) as {
        c: number;
      }
    ).c;
    const items = this.db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ?${extra} ORDER BY id DESC LIMIT ? OFFSET ?`,
      )
      .all(conversationId, ...dateParams, ...attrParams, limit, offset) as MessageRow[];
    return { items, total, limit, offset };
  }

  // --- attachments (Phase 10: metadata only; bytes in MediaStore) --------

  createAttachment(input: {
    id: string;
    messageId: number | null;
    taskId: string | null;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    source: string;
  }): AttachmentRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO message_attachments (id, message_id, task_id, filename, mime_type, size_bytes, sha256, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.messageId,
        input.taskId,
        input.filename,
        input.mimeType,
        input.sizeBytes,
        input.sha256,
        input.source,
        now,
      );
    return {
      id: input.id,
      message_id: input.messageId,
      task_id: input.taskId,
      filename: input.filename,
      mime_type: input.mimeType,
      size_bytes: input.sizeBytes,
      sha256: input.sha256,
      source: input.source,
      created_at: now,
    };
  }

  getAttachment(id: string): AttachmentRow | null {
    return (
      (this.db
        .prepare('SELECT * FROM message_attachments WHERE id = ? ORDER BY rowid DESC LIMIT 1')
        .get(id) as AttachmentRow) ?? null
    );
  }

  /** Newest upload row not yet bound to any task, or null. */
  getUnboundAttachment(id: string): AttachmentRow | null {
    return (
      (this.db
        .prepare(
          'SELECT * FROM message_attachments WHERE id = ? AND message_id IS NULL AND task_id IS NULL ORDER BY rowid DESC LIMIT 1',
        )
        .get(id) as AttachmentRow) ?? null
    );
  }

  /** Bind an unbound upload row to a task/message. False when
   *  the row is already bound (possibly to another task, where
   *  the caller records a separate per-task row instead). */
  bindAttachment(id: string, messageId: number, taskId: string): boolean {
    const result = this.db
      .prepare(
        'UPDATE message_attachments SET message_id = ?, task_id = ? WHERE id = ? AND message_id IS NULL AND task_id IS NULL',
      )
      .run(messageId, taskId, id);
    return result.changes > 0;
  }

  listAttachmentsForTask(taskId: string): AttachmentRow[] {
    return this.db
      .prepare('SELECT * FROM message_attachments WHERE task_id = ? ORDER BY id ASC')
      .all(taskId) as AttachmentRow[];
  }

  listAttachmentsForMessage(messageId: number): AttachmentRow[] {
    return this.db
      .prepare('SELECT * FROM message_attachments WHERE message_id = ? ORDER BY id ASC')
      .all(messageId) as AttachmentRow[];
  }

  // --- overview / executions / audit / analytics (dashboard, read-only) ----

  /** Aggregate counts for the dashboard overview. No fabricated metrics:
   *  every field is a direct SQL aggregate over persisted rows. */
  getOverview(): {
    tasksByStatus: Record<string, number>;
    executionsByStatus: Record<string, number>;
    totalTasks: number;
    totalExecutions: number;
    totalConversations: number;
    totalMessages: number;
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    executionsWithUsage: number;
    avgDurationMs: number | null;
    recentTasks: TaskRow[];
    recentMessages: MessageRow[];
  } {
    const byStatus = (table: 'tasks' | 'executions'): Record<string, number> => {
      const rows = this.db
        .prepare(`SELECT status, COUNT(*) AS c FROM ${table} GROUP BY status`)
        .all() as { status: string; c: number }[];
      const out: Record<string, number> = {};
      for (const r of rows) out[r.status] = r.c;
      return out;
    };
    const count = (sql: string): number => (this.db.prepare(sql).get() as { c: number }).c;
    const usage = this.db
      .prepare(
        `SELECT COALESCE(SUM(input_tokens),0) AS input_tokens,
        COALESCE(SUM(output_tokens),0) AS output_tokens,
        COALESCE(SUM(cache_read_tokens),0) AS cache_read,
        COALESCE(SUM(cache_write_tokens),0) AS cache_write,
        COUNT(*) AS with_usage, AVG(duration_ms) AS avg_duration
      FROM executions WHERE input_tokens IS NOT NULL OR output_tokens IS NOT NULL OR duration_ms IS NOT NULL`,
      )
      .get() as {
      input_tokens: number;
      output_tokens: number;
      cache_read: number;
      cache_write: number;
      with_usage: number;
      avg_duration: number | null;
    };
    // Token sums must only count rows that actually reported usage.
    const hasUsage = this.db
      .prepare(
        'SELECT COUNT(*) AS c FROM executions WHERE input_tokens IS NOT NULL OR output_tokens IS NOT NULL',
      )
      .get() as { c: number };
    return {
      tasksByStatus: byStatus('tasks'),
      executionsByStatus: byStatus('executions'),
      totalTasks: count('SELECT COUNT(*) AS c FROM tasks'),
      totalExecutions: count('SELECT COUNT(*) AS c FROM executions'),
      totalConversations: count('SELECT COUNT(*) AS c FROM conversations'),
      totalMessages: count('SELECT COUNT(*) AS c FROM messages'),
      inputTokens: hasUsage.c > 0 ? usage.input_tokens : null,
      outputTokens: hasUsage.c > 0 ? usage.output_tokens : null,
      cacheReadTokens: hasUsage.c > 0 ? usage.cache_read : null,
      cacheWriteTokens: hasUsage.c > 0 ? usage.cache_write : null,
      executionsWithUsage: hasUsage.c,
      avgDurationMs: usage.avg_duration === null ? null : Math.round(usage.avg_duration),
      recentTasks: this.db
        .prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT 10')
        .all() as TaskRow[],
      recentMessages: this.db
        .prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 10')
        .all() as MessageRow[],
    };
  }

  listExecutionSummaries(filter: ListExecutionsFilter = {}): Page<ExecutionSummaryRow> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      conditions.push('e.status = ?');
      params.push(filter.status);
    }
    if (filter.model) {
      conditions.push('e.model = ?');
      params.push(filter.model);
    }
    if (filter.taskId) {
      conditions.push('e.task_id = ?');
      params.push(filter.taskId);
    }
    if (filter.conversationId) {
      conditions.push('t.conversation_id = ?');
      params.push(filter.conversationId);
    }
    if (filter.from) {
      conditions.push('e.started_at >= ?');
      params.push(filter.from);
    }
    if (filter.to) {
      conditions.push('e.started_at <= ?');
      params.push(filter.to);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = (
      this.db
        .prepare(`SELECT COUNT(*) AS c FROM executions e JOIN tasks t ON t.id = e.task_id ${where}`)
        .get(...params) as { c: number }
    ).c;
    const limit = clampLimit(filter.limit);
    const offset = filter.offset ?? 0;
    const items = this.db
      .prepare(
        `SELECT e.*, t.conversation_id, t.prompt, t.source FROM executions e JOIN tasks t ON t.id = e.task_id ${where} ORDER BY e.started_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as ExecutionSummaryRow[];
    return { items, total, limit, offset };
  }

  getExecutionSummary(id: string): {
    execution: ExecutionSummaryRow;
    task: TaskRow;
    conversation: ConversationRow | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT e.*, t.conversation_id, t.prompt, t.source FROM executions e JOIN tasks t ON t.id = e.task_id WHERE e.id = ?`,
      )
      .get(id) as ExecutionSummaryRow | undefined;
    if (!row) return null;
    return {
      execution: row,
      task: this.getTask(row.task_id) as TaskRow,
      conversation: this.getConversation(row.conversation_id),
    };
  }

  listAllApprovals(limit = 200): ApprovalRow[] {
    return this.db
      .prepare('SELECT * FROM approvals ORDER BY requested_at DESC LIMIT ?')
      .all(clampLimit(limit)) as ApprovalRow[];
  }

  /**
   * Unified audit feed over three persisted sources. Model-generated text
   * (message_update/message_end) is origin='model'; only tool_execution_*
   * events are origin='tool' and therefore evidence of an actual tool run.
   * Authorization denials are not persisted (debug log only), so no auth
   * kind is fabricated — callers surface that as unavailable.
   */
  listAudit(filter: AuditFilter = {}): Page<AuditEntry> {
    const limit = clampLimit(filter.limit);
    const offset = filter.offset ?? 0;
    const from = filter.from ? `${filter.from}T00:00:00.000Z` : null;
    const to = filter.to ? `${filter.to}T23:59:59.999Z` : null;
    // Normalize full ISO inputs as-is when they already contain 'T'.
    const fromVal = filter.from?.includes('T') ? filter.from : from;
    const toVal = filter.to?.includes('T') ? filter.to : to;
    const branches: string[] = [];
    const params: unknown[] = [];
    // Branch 1: status transitions
    {
      const conds: string[] = [];
      const p: unknown[] = [];
      if (filter.kind && !['transition'].includes(filter.kind)) conds.push('1=0');
      if (filter.taskId) {
        conds.push('h.task_id = ?');
        p.push(filter.taskId);
      }
      if (filter.conversationId) {
        conds.push('t.conversation_id = ?');
        p.push(filter.conversationId);
      }
      if (filter.model) {
        conds.push('t.model = ?');
        p.push(filter.model);
      }
      if (filter.status) {
        conds.push('h.to_status = ?');
        p.push(filter.status);
      }
      if (fromVal) {
        conds.push('h.at >= ?');
        p.push(fromVal);
      }
      if (toVal) {
        conds.push('h.at <= ?');
        p.push(toVal);
      }
      branches.push(`SELECT 'transition' AS kind, 'system' AS origin, 'status_transition' AS event_type, h.at AS at,
        h.task_id AS task_id, NULL AS execution_id, t.conversation_id AS conversation_id, t.model AS model,
        h.to_status AS status,
        json_object('from_status', h.from_status, 'to_status', h.to_status, 'reason', h.reason) AS payload
        FROM task_status_history h JOIN tasks t ON t.id = h.task_id ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}`);
      params.push(...p);
    }
    // Branch 2: execution events
    {
      const conds: string[] = [];
      const p: unknown[] = [];
      if (filter.kind && !['tool', 'execution', 'model'].includes(filter.kind)) conds.push('1=0');
      if (filter.kind === 'tool') conds.push("ee.event_type LIKE 'tool\\_%' ESCAPE '\\'");
      if (filter.kind === 'model')
        conds.push("ee.event_type IN ('message_update', 'message_end', 'message_start')");
      if (filter.kind === 'execution')
        conds.push(
          "ee.event_type NOT LIKE 'tool\\_%' ESCAPE '\\' AND ee.event_type NOT IN ('message_update', 'message_end', 'message_start')",
        );
      if (filter.eventType) {
        conds.push('ee.event_type = ?');
        p.push(filter.eventType);
      }
      if (filter.taskId) {
        conds.push('e.task_id = ?');
        p.push(filter.taskId);
      }
      if (filter.conversationId) {
        conds.push('t.conversation_id = ?');
        p.push(filter.conversationId);
      }
      if (filter.model) {
        conds.push('e.model = ?');
        p.push(filter.model);
      }
      if (filter.status) {
        conds.push('e.status = ?');
        p.push(filter.status);
      }
      if (fromVal) {
        conds.push('ee.created_at >= ?');
        p.push(fromVal);
      }
      if (toVal) {
        conds.push('ee.created_at <= ?');
        p.push(toVal);
      }
      branches.push(`SELECT CASE WHEN ee.event_type LIKE 'tool\\_%' ESCAPE '\\' THEN 'tool' WHEN ee.event_type IN ('message_update', 'message_end', 'message_start') THEN 'model' ELSE 'execution' END AS kind,
        CASE WHEN ee.event_type LIKE 'tool\\_%' ESCAPE '\\' THEN 'tool' WHEN ee.event_type IN ('message_update', 'message_end', 'message_start') THEN 'model' ELSE 'system' END AS origin,
        ee.event_type, ee.created_at AS at, e.task_id, ee.execution_id, t.conversation_id, e.model, e.status, ee.payload
        FROM execution_events ee JOIN executions e ON e.id = ee.execution_id JOIN tasks t ON t.id = e.task_id ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}`);
      params.push(...p);
    }
    // Branch 3: approvals
    {
      const conds: string[] = [];
      const p: unknown[] = [];
      if (filter.kind && filter.kind !== 'approval') conds.push('1=0');
      if (filter.taskId) {
        conds.push('a.task_id = ?');
        p.push(filter.taskId);
      }
      if (filter.conversationId) {
        conds.push('t.conversation_id = ?');
        p.push(filter.conversationId);
      }
      if (filter.status) {
        conds.push('a.status = ?');
        p.push(filter.status);
      }
      if (fromVal) {
        conds.push('a.requested_at >= ?');
        p.push(fromVal);
      }
      if (toVal) {
        conds.push('a.requested_at <= ?');
        p.push(toVal);
      }
      branches.push(`SELECT 'approval' AS kind, 'system' AS origin, 'approval' AS event_type, a.requested_at AS at,
        a.task_id, NULL AS execution_id, t.conversation_id, NULL AS model, a.status,
        json_object('action', a.action, 'details', a.details, 'decided_at', a.decided_at, 'decided_by', a.decided_by) AS payload
        FROM approvals a LEFT JOIN tasks t ON t.id = a.task_id ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}`);
      params.push(...p);
    }
    const union = branches.join(' UNION ALL ');
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM (${union})`).get(...params) as { c: number }
    ).c;
    const rows = this.db
      .prepare(`SELECT * FROM (${union}) ORDER BY at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as (AuditEntry & { payload: string })[];
    const items: AuditEntry[] = rows.map((r) => {
      let payload: unknown = r.payload;
      try {
        payload = JSON.parse(r.payload);
      } catch {
        /* keep raw string */
      }
      return { ...r, payload };
    });
    return { items, total, limit, offset };
  }

  /** Analytics computed only from persisted executions / events. */
  getAnalytics(days = 30): {
    days: number;
    daily: {
      date: string;
      executions: number;
      completed: number;
      failed: number;
      inputTokens: number;
      outputTokens: number;
      avgDurationMs: number | null;
    }[];
    byStatus: Record<string, number>;
    byModel: {
      model: string;
      executions: number;
      inputTokens: number;
      outputTokens: number;
      avgDurationMs: number | null;
    }[];
    toolUsage: {
      tool: string;
      starts: number;
      ends: number;
      errors: number;
      avgDurationMs: number | null;
    }[];
    duration: { count: number; avgMs: number | null; p95Ms: number | null; maxMs: number | null };
    successRate: number | null;
    unavailable: string[];
  } {
    const safeDays = Math.min(Math.max(Math.trunc(days) || 30, 1), 365);
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();
    const dailyRows = this.db
      .prepare(
        `SELECT substr(started_at, 1, 10) AS date, COUNT(*) AS executions,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status IN ('failed', 'interrupted') THEN 1 ELSE 0 END) AS failed,
      COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens,
      AVG(duration_ms) AS avg_duration FROM executions WHERE started_at >= ? GROUP BY date ORDER BY date ASC`,
      )
      .all(cutoff) as {
      date: string;
      executions: number;
      completed: number;
      failed: number;
      input_tokens: number;
      output_tokens: number;
      avg_duration: number | null;
    }[];
    const byDate = new Map(dailyRows.map((r) => [r.date, r]));
    const daily: ReturnType<Store['getAnalytics']>['daily'] = [];
    for (let i = safeDays - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      const row = byDate.get(date);
      daily.push({
        date,
        executions: row?.executions ?? 0,
        completed: row?.completed ?? 0,
        failed: row?.failed ?? 0,
        inputTokens: row?.input_tokens ?? 0,
        outputTokens: row?.output_tokens ?? 0,
        avgDurationMs:
          row?.avg_duration === null || row?.avg_duration === undefined
            ? null
            : Math.round(row.avg_duration),
      });
    }
    const byStatusRows = this.db
      .prepare('SELECT status, COUNT(*) AS c FROM tasks GROUP BY status')
      .all() as { status: string; c: number }[];
    const byStatus: Record<string, number> = {};
    for (const r of byStatusRows) byStatus[r.status] = r.c;
    const modelRows = this.db
      .prepare(
        `SELECT COALESCE(model, '(unknown)') AS model, COUNT(*) AS executions,
      COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens, AVG(duration_ms) AS avg_duration
      FROM executions GROUP BY model ORDER BY executions DESC`,
      )
      .all() as {
      model: string;
      executions: number;
      input_tokens: number;
      output_tokens: number;
      avg_duration: number | null;
    }[];
    const durations = (
      this.db
        .prepare(
          'SELECT duration_ms FROM executions WHERE duration_ms IS NOT NULL ORDER BY duration_ms ASC',
        )
        .all() as { duration_ms: number }[]
    ).map((r) => r.duration_ms);
    const toolEvents = this.db
      .prepare(
        "SELECT event_type, payload FROM execution_events WHERE event_type IN ('tool_execution_start', 'tool_execution_end')",
      )
      .all() as { event_type: string; payload: string }[];
    const toolMap = new Map<
      string,
      { starts: number; ends: number; errors: number; durations: number[] }
    >();
    for (const ev of toolEvents) {
      let parsed: { toolName?: unknown; isError?: unknown; durationMs?: unknown } = {};
      try {
        parsed = JSON.parse(ev.payload) as typeof parsed;
      } catch {
        continue;
      }
      if (typeof parsed.toolName !== 'string') continue;
      const entry = toolMap.get(parsed.toolName) ?? {
        starts: 0,
        ends: 0,
        errors: 0,
        durations: [],
      };
      if (ev.event_type === 'tool_execution_start') entry.starts += 1;
      else {
        entry.ends += 1;
        if (parsed.isError === true) entry.errors += 1;
        if (typeof parsed.durationMs === 'number') entry.durations.push(parsed.durationMs);
      }
      toolMap.set(parsed.toolName, entry);
    }
    const terminal =
      (byStatus['completed'] ?? 0) +
      (byStatus['failed'] ?? 0) +
      (byStatus['cancelled'] ?? 0) +
      (byStatus['interrupted'] ?? 0);
    return {
      days: safeDays,
      daily,
      byStatus,
      byModel: modelRows.map((r) => ({
        model: r.model,
        executions: r.executions,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        avgDurationMs: r.avg_duration === null ? null : Math.round(r.avg_duration),
      })),
      toolUsage: [...toolMap.entries()]
        .map(([tool, v]) => ({
          tool,
          starts: v.starts,
          ends: v.ends,
          errors: v.errors,
          avgDurationMs: v.durations.length
            ? Math.round(v.durations.reduce((a, b) => a + b, 0) / v.durations.length)
            : null,
        }))
        .sort((a, b) => b.starts - a.starts),
      duration: {
        count: durations.length,
        avgMs: durations.length
          ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
          : null,
        p95Ms: durations.length
          ? (durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] ?? null)
          : null,
        maxMs: durations.length ? (durations.at(-1) ?? null) : null,
      },
      successRate: terminal > 0 ? (byStatus['completed'] ?? 0) / terminal : null,
      unavailable: [
        ...(durations.length === 0 ? ['execution durations: no finished executions yet'] : []),
        ...(modelRows.length === 0 ? ['model usage: no executions yet'] : []),
        ...(toolMap.size === 0 ? ['tool usage: no tool executions recorded yet'] : []),
      ],
    };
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
      action_digest: null,
      epoch: null,
      run_id: null,
      expires_at: null,
      consumed_at: null,
    };
    this.db
      .prepare(
        'INSERT INTO approvals (id, task_id, action, status, details, requested_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(row.id, row.task_id, row.action, row.status, row.details, row.requested_at);
    return row;
  }

  decideApproval(approvalId: string, decision: 'approved' | 'denied', decidedBy: string): boolean {
    // Expired pending grants are not decidable: an approval
    // past its expiry must never be approved (or denied into a
    // live state) by a late click. Null expiry = no deadline.
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        "UPDATE approvals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending' AND (expires_at IS NULL OR expires_at > ?)",
      )
      .run(decision, now, decidedBy, approvalId, now);
    return result.changes > 0;
  }

  /** Transition pending approvals past expiry to 'expired'
   *  (audit history is preserved). Returns rows expired. */
  expirePendingApprovals(nowIso: string = new Date().toISOString()): number {
    const result = this.db
      .prepare(
        "UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?",
      )
      .run(nowIso);
    return result.changes;
  }

  countPendingApprovals(): number {
    return (
      this.db
        .prepare(
          "SELECT COUNT(*) AS c FROM approvals WHERE status = 'pending' AND (expires_at IS NULL OR expires_at > ?)",
        )
        .get(new Date().toISOString()) as { c: number }
    ).c;
  }

  /** Actionable (pending, unexpired) approvals only, newest
   *  first. Expires stale rows first so the banner never has
   *  to filter or download historical decisions. */
  listPendingApprovals(limit = 50): ApprovalRow[] {
    const now = new Date().toISOString();
    this.expirePendingApprovals(now);
    return this.db
      .prepare(
        "SELECT * FROM approvals WHERE status = 'pending' AND (expires_at IS NULL OR expires_at > ?) ORDER BY requested_at DESC LIMIT ?",
      )
      .all(now, limit) as ApprovalRow[];
  }

  /** Pending approvals bound to one native session, newest first.
   *  A trusted binding is a submit bridge command for the
   *  approval's run recording this session, or a task whose
   *  pi_session_id is this session. Unbound approvals (no run,
   *  no submit record) are never shown over a conversation:
   *  they stay visible only in the unfiltered pending list. */
  listPendingApprovalsForSession(sessionId: string, limit = 50): ApprovalRow[] {
    const now = new Date().toISOString();
    this.expirePendingApprovals(now);
    return this.db
      .prepare(
        `SELECT * FROM approvals WHERE status = 'pending'
           AND (expires_at IS NULL OR expires_at > ?)
           AND (run_id IN (SELECT run_id FROM bridge_commands
                             WHERE op = 'submit'
                               AND json_extract(payload_json, '$.sessionId') = ?)
                OR task_id IN (SELECT id FROM tasks WHERE pi_session_id = ?))
           ORDER BY requested_at DESC LIMIT ?`,
      )
      .all(now, sessionId, sessionId, clampLimit(limit)) as ApprovalRow[];
  }

  countNativeSessions(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM native_sessions').get() as { c: number }).c;
  }

  listApprovalsForRun(runId: string): ApprovalRow[] {
    return this.db
      .prepare('SELECT * FROM approvals WHERE run_id = ? ORDER BY requested_at ASC')
      .all(runId) as ApprovalRow[];
  }

  listApprovals(taskId: string): ApprovalRow[] {
    return this.db
      .prepare('SELECT * FROM approvals WHERE task_id = ? ORDER BY requested_at ASC')
      .all(taskId) as ApprovalRow[];
  }

  getApproval(id: string): ApprovalRow | null {
    const row = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as
      ApprovalRow | undefined;
    return row ?? null;
  }

  createApprovalWithGrant(input: {
    taskId: string | null;
    action: string;
    details?: string | null;
    actionDigest: string;
    epoch: number;
    runId: string;
    expiresAt: string;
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
      action_digest: input.actionDigest,
      epoch: input.epoch,
      run_id: input.runId,
      expires_at: input.expiresAt,
      consumed_at: null,
    };
    this.db
      .prepare(
        `INSERT INTO approvals (id, task_id, action, status, details, requested_at, action_digest, epoch, run_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.task_id,
        row.action,
        row.status,
        row.details,
        row.requested_at,
        row.action_digest,
        row.epoch,
        row.run_id,
        row.expires_at,
      );
    return row;
  }

  /**
   * One-use grant consumption (task 04.5). Succeeds exactly
   * once, only for an approved, unexpired grant whose digest,
   * epoch, and run scope all match. Forged, modified, expired,
   * or reused grants are denied.
   */
  consumeApproval(
    approvalId: string,
    grant: { digest: string; epoch: number; runId: string },
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE approvals SET consumed_at = ?
         WHERE id = ? AND status = 'approved' AND consumed_at IS NULL
           AND action_digest = ? AND epoch = ? AND run_id = ?
           AND expires_at IS NOT NULL AND expires_at > ?`,
      )
      .run(
        new Date().toISOString(),
        approvalId,
        grant.digest,
        grant.epoch,
        grant.runId,
        new Date().toISOString(),
      );
    return result.changes > 0;
  }

  // ---- Auth identity (task 02.1). Hashes only; never raw
  // passwords or session tokens. ----

  getOwnerCredentialHash(): string | null {
    const row = this.db
      .prepare('SELECT password_hash FROM owner_credentials WHERE id = 1')
      .get() as { password_hash: string } | undefined;
    return row?.password_hash ?? null;
  }

  setOwnerCredentialHash(passwordHash: string): void {
    this.db
      .prepare(
        `INSERT INTO owner_credentials (id, password_hash, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at`,
      )
      .run(passwordHash, new Date().toISOString());
  }

  createBrowserSession(input: {
    id: string;
    tokenHash: string;
    idleExpiresAt: string;
    absoluteExpiresAt: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO browser_sessions
           (id, token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(input.id, input.tokenHash, now, now, input.idleExpiresAt, input.absoluteExpiresAt);
  }

  getBrowserSessionByTokenHash(tokenHash: string): BrowserSessionRow | null {
    const row = this.db
      .prepare('SELECT * FROM browser_sessions WHERE token_hash = ?')
      .get(tokenHash) as BrowserSessionRow | undefined;
    return row ?? null;
  }

  touchBrowserSession(id: string, idleExpiresAt: string): void {
    this.db
      .prepare(
        'UPDATE browser_sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ? AND revoked_at IS NULL',
      )
      .run(new Date().toISOString(), idleExpiresAt, id);
  }

  revokeBrowserSession(id: string): boolean {
    const result = this.db
      .prepare('UPDATE browser_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id);
    return result.changes > 0;
  }

  revokeAllBrowserSessions(): number {
    const result = this.db
      .prepare('UPDATE browser_sessions SET revoked_at = ? WHERE revoked_at IS NULL')
      .run(new Date().toISOString());
    return result.changes;
  }

  recordAuthAudit(event: string, detail?: string): void {
    this.db
      .prepare('INSERT INTO auth_audit (event, created_at, detail) VALUES (?, ?, ?)')
      .run(event, new Date().toISOString(), detail ?? null);
  }

  // ---- Bridge identity enrollment (task 03.3) ----

  enrollBridgeIdentity(input: {
    fingerprint: string;
    role: BridgeIdentityRole;
    label: string;
    workerId?: string;
    epoch?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO bridge_identities (fingerprint, role, label, worker_id, epoch, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(fingerprint) DO UPDATE SET role = excluded.role, label = excluded.label,
           worker_id = excluded.worker_id, epoch = excluded.epoch, revoked_at = NULL`,
      )
      .run(
        input.fingerprint,
        input.role,
        input.label,
        input.workerId ?? null,
        input.epoch ?? 0,
        new Date().toISOString(),
      );
  }

  getBridgeIdentity(fingerprint: string): BridgeIdentityRow | null {
    const row = this.db
      .prepare('SELECT * FROM bridge_identities WHERE fingerprint = ?')
      .get(fingerprint) as BridgeIdentityRow | undefined;
    return row ?? null;
  }

  recordBridgeHeartbeat(workerId: string, epoch: number): void {
    this.db
      .prepare(
        `INSERT INTO bridge_heartbeats (worker_id, epoch, last_seen_at) VALUES (?, ?, ?)
         ON CONFLICT(worker_id) DO UPDATE SET epoch = excluded.epoch, last_seen_at = excluded.last_seen_at`,
      )
      .run(workerId, epoch, new Date().toISOString());
  }

  lastBridgeHeartbeat(): { workerId: string; epoch: number; lastSeenAt: string } | null {
    const row = this.db
      .prepare(
        'SELECT worker_id, epoch, last_seen_at FROM bridge_heartbeats ORDER BY last_seen_at DESC LIMIT 1',
      )
      .get() as { worker_id: string; epoch: number; last_seen_at: string } | undefined;
    return row ? { workerId: row.worker_id, epoch: row.epoch, lastSeenAt: row.last_seen_at } : null;
  }

  revokeBridgeIdentity(fingerprint: string): boolean {
    const result = this.db
      .prepare(
        'UPDATE bridge_identities SET revoked_at = ? WHERE fingerprint = ? AND revoked_at IS NULL',
      )
      .run(new Date().toISOString(), fingerprint);
    return result.changes > 0;
  }

  listBridgeIdentities(): BridgeIdentityRow[] {
    return this.db
      .prepare('SELECT * FROM bridge_identities ORDER BY created_at ASC')
      .all() as BridgeIdentityRow[];
  }

  // ---- Bridge delivery journal (task 03.4) ----

  /** Bridge commands enqueued for a run (tests / diagnostics). */
  listBridgeCommandsForRun(runId: string): BridgeCommandRow[] {
    return this.db
      .prepare('SELECT * FROM bridge_commands WHERE run_id = ? ORDER BY created_at ASC')
      .all(runId) as BridgeCommandRow[];
  }

  /** Latest submit run for a native session (UI.3b correlation).
   *  SQL json_extract + LIMIT 1 returns only the newest match;
   *  never materializes the whole bridge command table. */
  latestSubmitRunForSession(nativeId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT run_id FROM bridge_commands WHERE op = 'submit' AND json_extract(payload_json, '$.sessionId') = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(nativeId) as { run_id: string } | undefined;
    return row?.run_id ?? null;
  }

  /** Run bound to a specific task, via the taskId recorded in
   *  the submit bridge payload. Null while the task is queued
   *  and no bridge command exists yet. */
  submitRunForTask(taskId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT run_id FROM bridge_commands WHERE op = 'submit' AND json_extract(payload_json, '$.taskId') = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(taskId) as { run_id: string } | undefined;
    return row?.run_id ?? null;
  }

  /** Latest queued/running task for a native ref, or null.
   *  This is the authoritative busy source for reconciliation:
   *  history reads never imply idle. A running task wins over
   *  a newer queued one so Stop targets the work actually
   *  executing, not the next turn. */
  activeNativeTask(ref: string): TaskRow | null {
    const conversation = this.findConversation('web', `native:${ref}`);
    if (!conversation) return null;
    const row = this.db
      .prepare(
        "SELECT * FROM tasks WHERE conversation_id = ? AND status IN ('queued', 'running') ORDER BY CASE WHEN status = 'running' THEN 0 ELSE 1 END, created_at DESC LIMIT 1",
      )
      .get(conversation.id) as TaskRow | undefined;
    return row ?? null;
  }

  /** Queued (not yet running) tasks for a native ref, oldest
   *  first. These are the durable queued turns behind the
   *  queue display; in-process Pi steer/follow-up queues have
   *  no read-only RPC and are not invented here. */
  queuedNativeTasks(ref: string, limit = 20): TaskRow[] {
    const conversation = this.findConversation('web', `native:${ref}`);
    if (!conversation) return [];
    return this.db
      .prepare(
        "SELECT * FROM tasks WHERE conversation_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT ?",
      )
      .all(conversation.id, limit) as TaskRow[];
  }

  /** Latest acked response body for a run (SSH diagnostics, 09.0b). */
  getBridgeCommandResponse(runId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT response_body FROM bridge_commands WHERE run_id = ? AND response_body IS NOT NULL AND status = 'done' ORDER BY completed_at DESC LIMIT 1",
      )
      .get(runId) as { response_body: string } | undefined;
    return row?.response_body ?? null;
  }

  getBridgeCommand(id: string): BridgeCommandRow | null {
    const row = this.db.prepare('SELECT * FROM bridge_commands WHERE id = ?').get(id) as
      BridgeCommandRow | undefined;
    return row ?? null;
  }

  /** Run ids with an in-flight (claimed or started) command,
   *  for relay restart event recovery (04.9e4). */
  activeBridgeRunIds(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT run_id FROM bridge_commands WHERE status IN ('claimed', 'started')")
      .all() as { run_id: string }[];
    return rows.map((row) => row.run_id);
  }

  insertBridgeCommand(input: {
    id: string;
    runId: string;
    op: string;
    payloadDigest: string;
    payloadJson: string;
    epoch: number;
    expiresAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO bridge_commands
           (id, run_id, op, payload_digest, payload_json, epoch, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        input.id,
        input.runId,
        input.op,
        input.payloadDigest,
        input.payloadJson,
        input.epoch,
        new Date().toISOString(),
        input.expiresAt,
      );
  }

  claimNextBridgeCommand(workerId: string): BridgeCommandRow | null {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare(
          `SELECT * FROM bridge_commands
           WHERE status = 'pending' AND expires_at > ?
           ORDER BY created_at ASC LIMIT 1`,
        )
        .get(new Date().toISOString()) as BridgeCommandRow | undefined;
      if (!row) return null;
      this.db
        .prepare(
          "UPDATE bridge_commands SET status = 'claimed', claimed_by = ? WHERE id = ? AND status = 'pending'",
        )
        .run(workerId, row.id);
      return { ...row, status: 'claimed' as const, claimed_by: workerId };
    });
    return tx();
  }

  ackBridgeCommand(id: string, workerId: string): boolean {
    const result = this.db
      .prepare(
        "UPDATE bridge_commands SET status = 'started', acked_at = ? WHERE id = ? AND status = 'claimed' AND claimed_by = ?",
      )
      .run(new Date().toISOString(), id, workerId);
    return result.changes > 0;
  }

  completeBridgeCommand(
    id: string,
    workerId: string,
    responseDigest: string,
    responseBody?: string,
  ): boolean {
    // Structured worker responses (session discovery, model
    // catalog, history) legitimately exceed the old 64 KiB cap;
    // truncating them broke JSON parsing and left the sidebar
    // permanently stale. 4 MiB stays bounded for a single
    // command response.
    const body = responseBody?.slice(0, 4 * 1024 * 1024) ?? null;
    const result = this.db
      .prepare(
        "UPDATE bridge_commands SET status = 'done', completed_at = ?, response_digest = ?, response_body = ? WHERE id = ? AND status = 'started' AND claimed_by = ?",
      )
      .run(new Date().toISOString(), responseDigest, body, id, workerId);
    return result.changes > 0;
  }

  /** Terminally reject a claimed/pending command without dispatch (stale epoch, uncertain).
   *  An optional sanitized reason is stored so callers can report
   *  the actual failure instead of a bare expired status. */
  rejectBridgeCommand(id: string, workerId: string, reason?: string): boolean {
    const result = this.db
      .prepare(
        "UPDATE bridge_commands SET status = 'expired', error = ? WHERE id = ? AND (status = 'pending' OR (status = 'claimed' AND claimed_by = ?))",
      )
      .run(reason ? reason.slice(0, 500) : null, id, workerId);
    return result.changes > 0;
  }

  expireBridgeCommands(): number {
    const result = this.db
      .prepare(
        "UPDATE bridge_commands SET status = 'expired' WHERE status IN ('pending', 'claimed') AND expires_at <= ?",
      )
      .run(new Date().toISOString());
    return result.changes;
  }

  countBridgeCommandsByOp(op: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM bridge_commands WHERE op = ?')
      .get(op) as {
      n: number;
    };
    return row.n;
  }

  upsertNativeSession(input: {
    nativeId: string;
    ref: string;
    title?: string | null;
    projectScope?: string | null;
    parentNativeId?: string | null;
  }): NativeSessionRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO native_sessions (native_id, ref, title, project_scope, parent_native_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(native_id) DO UPDATE SET
           title = COALESCE(excluded.title, native_sessions.title),
           project_scope = COALESCE(excluded.project_scope, native_sessions.project_scope),
           parent_native_id = COALESCE(excluded.parent_native_id, native_sessions.parent_native_id),
           updated_at = excluded.updated_at`,
      )
      .run(
        input.nativeId,
        input.ref,
        input.title ?? null,
        input.projectScope ?? null,
        input.parentNativeId ?? null,
        now,
        now,
      );
    return this.getNativeSessionByNativeId(input.nativeId)!;
  }

  getNativeSessionByRef(ref: string): NativeSessionRow | null {
    const row = this.db.prepare('SELECT * FROM native_sessions WHERE ref = ?').get(ref) as
      NativeSessionRow | undefined;
    return row ?? null;
  }

  getNativeSessionByNativeId(nativeId: string): NativeSessionRow | null {
    const row = this.db
      .prepare('SELECT * FROM native_sessions WHERE native_id = ?')
      .get(nativeId) as NativeSessionRow | undefined;
    return row ?? null;
  }

  listNativeSessions(options: {
    projectScope?: string;
    limit?: number;
    offset?: number;
    /** Archived rows are hidden from the catalog by default;
     *  only reconciliation/history tooling opts in. */
    includeArchived?: boolean;
  }): NativeSessionRow[] {
    const limit = Math.min(options.limit ?? 50, 200);
    const offset = options.offset ?? 0;
    const archivedClause = options.includeArchived ? '' : ' AND archived_at IS NULL';
    if (options.projectScope !== undefined) {
      return this.db
        .prepare(
          `SELECT * FROM native_sessions WHERE project_scope = ?${archivedClause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
        )
        .all(options.projectScope, limit, offset) as NativeSessionRow[];
    }
    return this.db
      .prepare(
        `SELECT * FROM native_sessions WHERE 1 = 1${archivedClause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as NativeSessionRow[];
  }

  /** Every catalog row, walked in 200-row pages. Used where
   *  a bounded catalog would silently drop older sessions
   *  (content-search ref mapping); callers that only need the
   *  recent slice should use listNativeSessions directly. */
  listAllNativeSessions(options: { includeArchived?: boolean } = {}): NativeSessionRow[] {
    const rows: NativeSessionRow[] = [];
    for (let offset = 0; offset < 100_000; offset += 200) {
      const page = this.listNativeSessions({ ...options, limit: 200, offset });
      rows.push(...page);
      if (page.length < 200) break;
    }
    return rows;
  }

  /** Record a worker-confirmed archive. Idempotent: returns
   *  true only when this call set the marker. The row, and
   *  every task/metric/audit record referencing it, is kept. */
  markNativeSessionArchived(ref: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE native_sessions SET archived_at = ?, busy = 0, updated_at = ? WHERE ref = ? AND archived_at IS NULL`,
      )
      .run(new Date().toISOString(), new Date().toISOString(), ref);
    return result.changes > 0;
  }

  getPreference(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM app_preferences WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value ?? null;
  }

  setPreference(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_preferences (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, new Date().toISOString());
  }

  renameNativeSession(ref: string, title: string): boolean {
    const result = this.db
      .prepare('UPDATE native_sessions SET title = ?, updated_at = ? WHERE ref = ?')
      .run(title, new Date().toISOString(), ref);
    return result.changes > 0;
  }

  setNativeSessionBusy(ref: string, busy: boolean): boolean {
    const result = this.db
      .prepare('UPDATE native_sessions SET busy = ?, updated_at = ? WHERE ref = ?')
      .run(busy ? 1 : 0, new Date().toISOString(), ref);
    return result.changes > 0;
  }

  getIdempotentTask(key: string): string | null {
    const row = this.db.prepare('SELECT task_id FROM task_idempotency WHERE key = ?').get(key) as
      { task_id: string } | undefined;
    return row?.task_id ?? null;
  }

  recordIdempotency(key: string, taskId: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO task_idempotency (key, task_id, created_at) VALUES (?, ?, ?)')
      .run(key, taskId, new Date().toISOString());
  }

  setTaskPiSessionId(taskId: string, piSessionId: string): boolean {
    const result = this.db
      .prepare('UPDATE tasks SET pi_session_id = ? WHERE id = ?')
      .run(piSessionId, taskId);
    return result.changes > 0;
  }

  getProfileOwnership(): ProfileOwnershipRow {
    return this.db
      .prepare('SELECT * FROM profile_ownership WHERE id = 1')
      .get() as ProfileOwnershipRow;
  }

  /**
   * Journal a transition, bumping the monotonic epoch. Returns
   * the new row, or null when the expected current state does
   * not match (overlap / stale writer).
   */
  setProfileOwnership(
    expectedState: ProfileOwnershipRow['state'],
    next: { state: ProfileOwnershipRow['state']; nonceHash?: string | null; owner?: string | null },
  ): ProfileOwnershipRow | null {
    const result = this.db
      .prepare(
        `UPDATE profile_ownership
         SET state = ?, nonce_hash = ?, owner = ?, epoch = epoch + 1, updated_at = ?
         WHERE id = 1 AND state = ?`,
      )
      .run(
        next.state,
        next.nonceHash ?? null,
        next.owner ?? null,
        new Date().toISOString(),
        expectedState,
      );
    if (result.changes === 0) return null;
    return this.getProfileOwnership();
  }

  hasPendingBridgeCommand(runId: string, op: string): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM bridge_commands WHERE run_id = ? AND op = ? AND status = 'pending' LIMIT 1",
      )
      .get(runId, op);
    return row !== undefined;
  }

  getBridgeEvent(runId: string, cursor: number): BridgeEventRow | null {
    const row = this.db
      .prepare('SELECT * FROM bridge_events WHERE run_id = ? AND cursor = ?')
      .get(runId, cursor) as BridgeEventRow | undefined;
    return row ?? null;
  }

  insertBridgeEvent(input: {
    runId: string;
    cursor: number;
    type: string;
    payloadJson: string;
    digest: string;
    epoch: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO bridge_events (run_id, cursor, type, payload_json, digest, epoch, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.runId,
        input.cursor,
        input.type,
        input.payloadJson,
        input.digest,
        input.epoch,
        new Date().toISOString(),
      );
  }

  pollBridgeEvents(runId: string, afterCursor: number, limit: number): BridgeEventRow[] {
    return this.db
      .prepare(
        'SELECT * FROM bridge_events WHERE run_id = ? AND cursor > ? ORDER BY cursor ASC LIMIT ?',
      )
      .all(runId, afterCursor, limit) as BridgeEventRow[];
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
