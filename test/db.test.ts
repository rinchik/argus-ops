import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';
import { Store, buildFtsQuery } from '../src/db/store.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function openTmp(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('migrations', () => {
  it('upgrades a v2 database to v3 auth tables without losing data', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    // Simulate a database created by the pre-02.1 release.
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    for (const migration of MIGRATIONS.slice(0, 2)) {
      db.transaction(() => {
        migration.up(db, { fts5 });
        db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        ).run(migration.version, migration.name, new Date().toISOString());
      })();
    }
    const upgraded = runMigrations(db, fts5);
    expect(upgraded.applied).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(upgraded.latestVersion).toBe(19);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toContain('owner_credentials');
    expect(tables).toContain('browser_sessions');
    expect(tables).toContain('auth_audit');
  });

  it('creates the baseline schema and is idempotent', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    expect(fts5).toBe(true);
    const first = runMigrations(db, fts5);
    expect(first.applied).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    expect(first.latestVersion).toBe(19);
    const second = runMigrations(db, fts5);
    expect(second.applied).toEqual([]);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((row) => row.name);
    expect(tables).toContain('tasks');
    expect(tables).toContain('conversations');
    expect(tables).toContain('executions');
    expect(tables).toContain('execution_events');
    expect(tables).toContain('messages');
    expect(tables).toContain('task_status_history');
    expect(tables).toContain('approvals');
    expect(tables).toContain('messages_fts');
    expect(tables).toContain('message_attachments');
    expect(tables).toContain('schema_migrations');
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('upgrades a v1 database: attribution columns, backfill, attachment table', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    // Simulate a pre-Phase-1 database: only migration v1 applied.
    const v1 = MIGRATIONS[0];
    if (!v1) throw new Error('migration v1 missing');
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    db.transaction(() => {
      v1.up(db, { fts5 });
      db.prepare('INSERT INTO schema_migrations VALUES (1, ?, ?)').run(
        'baseline',
        new Date().toISOString(),
      );
    })();
    db.prepare(
      `INSERT INTO conversations (id, source, channel_id, guild_id, title, created_at, last_activity_at)
       VALUES ('conv-v1', 'discord', 'c1', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO messages (conversation_id, task_id, role, content, created_at) VALUES ('conv-v1', NULL, 'user', 'old prompt', '2026-01-01T00:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO messages (conversation_id, task_id, role, content, created_at) VALUES ('conv-v1', NULL, 'assistant', 'old answer', '2026-01-01T00:01:00.000Z')`,
    ).run();

    const result = runMigrations(db, fts5);
    expect(result.applied).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    const rows = db.prepare('SELECT * FROM messages ORDER BY id').all() as {
      role: string;
      direction: string;
      kind: string;
      sender_id: string | null;
    }[];
    expect(rows).toMatchObject([
      { role: 'user', direction: 'inbound', kind: 'task', sender_id: null },
      { role: 'assistant', direction: 'outbound', kind: 'result', sender_id: null },
    ]);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((r) => r.name);
    expect(tables).toContain('message_attachments');
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('enforces WAL mode and foreign keys', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db } = openDatabase(join(dir, 'test.db'));
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('rolls back a failed migration entirely', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    const countBefore = (
      db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get() as { c: number }
    ).c;
    // Inject a broken migration and expect the transaction (and any DDL in it) to roll back.
    expect(() =>
      db.transaction(() => {
        db.exec('CREATE TABLE boom (x INTEGER)');
        throw new Error('simulated failure');
      })(),
    ).toThrow('simulated failure');
    const after = (
      db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE name='boom'").get() as { c: number }
    ).c;
    expect(after).toBe(0);
    const countAfter = (
      db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get() as { c: number }
    ).c;
    expect(countAfter).toBe(countBefore);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('store: tasks and conversations', () => {
  it('creates a conversation, task, and status history in one flow', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: 'g1',
    });
    const task = s.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'check disk usage',
    });
    expect(task.status).toBe('queued');
    const history = s.listStatusHistory(task.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ from_status: null, to_status: 'queued' });

    const listed = s.listTasks({ status: 'queued' });
    expect(listed.total).toBe(1);
    expect(listed.items[0]?.id).toBe(task.id);
  });

  it('stores provider separately from a slash-containing model id', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'web',
      channelId: 'native:ns_test',
      guildId: null,
    });
    const task = s.createTask({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'hello',
      piSessionId: 'native-1',
      model: 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M',
      provider: 'ollama',
    });
    expect(task.provider).toBe('ollama');
    expect(s.activeNativeTask('ns_test')?.id).toBe(task.id);
    expect(s.submitRunForTask(task.id)).toBeNull();
    s.insertBridgeCommand({
      id: 'cmd-1',
      runId: 'run-cmd-1',
      op: 'submit',
      payloadDigest: 'd',
      payloadJson: JSON.stringify({ taskId: task.id, sessionId: 'native-1' }),
      epoch: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(s.submitRunForTask(task.id)).toBe('run-cmd-1');
    expect(s.latestSubmitRunForSession('native-1')).toBe('run-cmd-1');
    // A newer queued task must not shadow the running one:
    // Stop and stream binding target the executing work.
    const queued = s.createTask({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'next',
      piSessionId: 'native-1',
    });
    s.transitionTask(task.id, 'running');
    expect(s.activeNativeTask('ns_test')?.id).toBe(task.id);
    expect(s.queuedNativeTasks('ns_test').map((t) => t.id)).toEqual([queued.id]);
  });

  it('transitions tasks atomically and records history', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const task = s.createTask({ conversationId: conversation.id, source: 'discord', prompt: 'p' });
    const ok = s.transitionTask(task.id, 'running', {
      started_at: new Date().toISOString(),
      pi_session_id: 'sess-1',
      model: 'test-model',
      reason: 'dispatched',
    });
    expect(ok).toBe(true);
    const updated = s.getTask(task.id);
    expect(updated?.status).toBe('running');
    expect(updated?.pi_session_id).toBe('sess-1');
    expect(s.listStatusHistory(task.id).map((h) => h.to_status)).toEqual(['queued', 'running']);

    s.transitionTask(task.id, 'completed', {
      result: 'all good',
      finished_at: new Date().toISOString(),
      duration_ms: 1234,
      input_tokens: 100,
      output_tokens: 42,
    });
    const done = s.getTask(task.id);
    expect(done?.status).toBe('completed');
    expect(done?.result).toBe('all good');
    expect(done?.duration_ms).toBe(1234);
  });

  it('returns false when transitioning a missing task', () => {
    const s = openTmp();
    expect(s.transitionTask('nope', 'running')).toBe(false);
  });

  it('recovers running tasks as interrupted and re-queues queued ones', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const running = s.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'a',
    });
    const queued = s.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'b',
    });
    const done = s.createTask({ conversationId: conversation.id, source: 'discord', prompt: 'c' });
    s.transitionTask(running.id, 'running');
    s.transitionTask(done.id, 'running');
    s.transitionTask(done.id, 'completed', { result: 'ok' });

    const recovery = s.recoverAfterRestart();
    expect(recovery.interrupted).toEqual([running.id]);
    expect(recovery.requeued).toEqual([queued.id]);
    expect(s.getTask(running.id)?.status).toBe('interrupted');
    expect(s.getTask(running.id)?.error).toContain('restarted');
    expect(s.getTask(queued.id)?.status).toBe('queued');
    expect(s.getTask(done.id)?.status).toBe('completed');
    const history = s.listStatusHistory(running.id);
    expect(history.at(-1)).toMatchObject({ from_status: 'running', to_status: 'interrupted' });
  });

  it('paginates task listing', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    for (let i = 0; i < 5; i++) {
      s.createTask({ conversationId: conversation.id, source: 'discord', prompt: `task ${i}` });
    }
    const page = s.listTasks({ limit: 2, offset: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.total).toBe(5);
  });
});

describe('store: executions and events', () => {
  it('persists execution events incrementally with monotonic sequence numbers', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const task = s.createTask({ conversationId: conversation.id, source: 'discord', prompt: 'p' });
    const execution = s.createExecution(task.id, { piSessionId: 'sess', model: 'm' });
    expect(s.listExecutionEvents(execution.id).total).toBe(0);

    s.appendExecutionEvent(execution.id, 'agent_start', {});
    s.appendExecutionEvent(execution.id, 'message_update', { delta: 'hi' });
    s.appendExecutionEvent(execution.id, 'tool_execution_start', { toolName: 'bash' });

    const events = s.listExecutionEvents(execution.id);
    expect(events.items.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events.items[1]?.payload).toBe('{"delta":"hi"}');

    const afterSeq = s.listExecutionEvents(execution.id, { afterSeq: 1 });
    expect(afterSeq.items.map((e) => e.seq)).toEqual([2, 3]);

    s.finishExecution(execution.id, 'completed', {
      durationMs: 500,
      usage: { input: 10, output: 20, cacheRead: 1, cacheWrite: 2 },
    });
    const finished = s.getExecution(execution.id);
    expect(finished?.status).toBe('completed');
    expect(finished?.duration_ms).toBe(500);
    expect(finished?.input_tokens).toBe(10);
  });
});

describe('store: messages and FTS search', () => {
  it('stores messages and searches them through FTS5', () => {
    const s = openTmp();
    expect(s.fts5).toBe(true);
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: 'check the nginx logs please',
    });
    s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'assistant',
      content: 'nginx logs look healthy',
    });

    const found = s.listMessages(conversation.id, { q: 'nginx' });
    expect(found.total).toBe(2);
    const other = s.createConversation({ source: 'discord', channelId: 'c2', guildId: null });
    expect(s.listMessages(other.id, { q: 'nginx' }).total).toBe(0);
  });

  it('stores and filters attributed messages (direction/kind/sender)', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const inbound = s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: '!status',
      direction: 'inbound',
      kind: 'command',
      senderId: 'user-1',
      senderDisplayName: 'rinchik',
      externalMessageId: 'msg-42',
      sentAt: '2026-12-21T10:00:00.000Z',
    });
    expect(inbound).toMatchObject({
      direction: 'inbound',
      kind: 'command',
      sender_id: 'user-1',
      sender_display_name: 'rinchik',
      external_message_id: 'msg-42',
      sent_at: '2026-12-21T10:00:00.000Z',
    });
    const reply = s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'assistant',
      content: 'No tasks yet.',
      direction: 'outbound',
      kind: 'command',
    });
    expect(reply.direction).toBe('outbound');
    expect(reply.sender_id).toBeNull();
    // Role defaults for legacy call sites.
    const taskMsg = s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: 'plain task',
    });
    expect(taskMsg).toMatchObject({ direction: 'inbound', kind: 'task' });
    expect(s.listMessages(conversation.id, { kind: 'command' }).total).toBe(2);
    expect(s.listMessages(conversation.id, { direction: 'inbound' }).total).toBe(2);
    expect(s.listMessages(conversation.id, { kind: 'command', direction: 'outbound' }).total).toBe(
      1,
    );
    expect(s.listMessages(conversation.id, { kind: 'task' }).items[0]?.content).toBe('plain task');
  });

  it('falls back to LIKE search when FTS5 is unavailable', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-db-'));
    const { db } = openDatabase(join(dir, 'test.db'));
    // Simulate an FTS-less build by skipping the FTS objects: run migrations
    // with fts5=false on a fresh connection is not possible post-hoc, so we
    // exercise the Store directly with fts5=false flag.
    runMigrations(db, false);
    const s = new Store(db, false);
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    s.appendMessage({
      conversationId: conversation.id,
      taskId: null,
      role: 'user',
      content: 'hello world',
    });
    const found = s.listMessages(conversation.id, { q: 'hello' });
    expect(found.total).toBe(1);
    s.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('builds safe FTS queries that cannot inject syntax', () => {
    expect(buildFtsQuery('nginx OR disk:usage "quoted"')).toBe(
      '"nginx" "OR" "disk:usage" """quoted"""',
    );
    expect(buildFtsQuery('a"b')).toBe('"a""b"');
  });
});

describe('store: approvals', () => {
  it('records pending approvals and decides them exactly once', () => {
    const s = openTmp();
    const conversation = s.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const task = s.createTask({ conversationId: conversation.id, source: 'discord', prompt: 'p' });
    const approval = s.createApproval({
      taskId: task.id,
      action: 'restart-service',
      details: 'nginx',
    });
    expect(approval.status).toBe('pending');
    expect(s.decideApproval(approval.id, 'approved', 'user-1')).toBe(true);
    expect(s.decideApproval(approval.id, 'denied', 'user-2')).toBe(false);
    const decided = s.listApprovals(task.id)[0];
    expect(decided?.status).toBe('approved');
    expect(decided?.decided_by).toBe('user-1');
  });
});
