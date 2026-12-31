import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { SessionManager } from '../src/sessions/manager.js';
import { TaskManager } from '../src/tasks/manager.js';
import type { Notifier } from '../src/core/types.js';
import type { PiSessionEvent } from '../src/pi/protocol.js';

/**
 * TaskManager tests use a FakePi that mirrors the real PiClient's contract
 * (same method names and event semantics) without spawning anything.
 */
class FakePi extends EventEmitter {
  newSessionCalls = 0;
  abortCalls = 0;
  promptCalls: string[] = [];
  sessionId = 'sess-0';
  mode: 'auto' | 'hang' | 'usage' = 'auto';
  failNextPrompt: string | null = null;
  private settledInfo: { aborted: boolean } | null = null;
  private pendingSettled: {
    resolve(i: { aborted: boolean }): void;
    reject(e: Error): void;
    timer: NodeJS.Timeout;
  } | null = null;

  isRunning(): boolean {
    return true;
  }

  async newSession(): Promise<{ cancelled: boolean }> {
    this.newSessionCalls += 1;
    this.sessionId = `sess-${this.newSessionCalls}`;
    this.settledInfo = null;
    return { cancelled: false };
  }

  async getState(): Promise<{ sessionId: string }> {
    return { sessionId: this.sessionId };
  }

  async prompt(message: string): Promise<{ disposition: 'started' }> {
    if (this.failNextPrompt) {
      const err = this.failNextPrompt;
      this.failNextPrompt = null;
      throw new Error(err);
    }
    // Mirror PiClient: a new prompt invalidates any previous settlement.
    this.settledInfo = null;
    this.promptCalls.push(message);
    if (this.mode === 'auto') {
      setTimeout(() => this.emitRun(message), 0);
    } else if (this.mode === 'usage') {
      setTimeout(() => this.emitRunWithUsage(message), 0);
    }
    return { disposition: 'started' };
  }

  async waitForSettled(timeoutMs: number): Promise<{ aborted: boolean }> {
    if (this.settledInfo) return this.settledInfo;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSettled = null;
        reject(new Error(`timed out waiting for agent_settled (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pendingSettled = { resolve, reject, timer };
    });
  }

  async abort(): Promise<void> {
    this.abortCalls += 1;
    if (this.mode === 'hang') {
      this.mode = 'auto';
      this.settle({ aborted: true });
    }
  }

  /** Simulate a multi-round run: two message_ends with usage. */
  emitRunWithUsage(prompt: string): void {
    this.emit('event', { type: 'agent_start' });
    this.emit('event', {
      type: 'message_end',
      usage: { input: 100, output: 20, cacheRead: 30, cacheWrite: 5 },
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'round one ' }],
        stopReason: 'toolUse',
      },
    });
    this.emit('event', {
      type: 'message_end',
      usage: { input: 150, output: 40, cacheRead: 60, cacheWrite: 7 },
      message: { role: 'assistant', content: [{ type: 'text', text: `answer to: ${prompt}` }] },
    });
    this.settle({ aborted: false });
  }

  /** Simulate a full run: events then settlement. */
  emitRun(prompt: string, text = `answer to: ${prompt}`): void {
    const events: PiSessionEvent[] = [
      { type: 'agent_start' },
      {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'partial ' },
      },
      {
        type: 'message_end',
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      },
      { type: 'agent_end', messages: [], willRetry: false },
    ];
    for (const event of events) this.emit('event', event);
    this.settle({ aborted: false });
  }

  /** Simulate a tool-using run. */
  emitRunWithTool(prompt: string): void {
    this.emit('event', { type: 'agent_start' });
    this.emit('event', {
      type: 'tool_execution_start',
      toolCallId: 'c1',
      toolName: 'bash',
      args: {},
    });
    this.emitRunWithToolInner(prompt);
  }

  private emitRunWithToolInner(prompt: string): void {
    this.emit('event', {
      type: 'message_end',
      message: { role: 'assistant', content: [{ type: 'text', text: `tool answer: ${prompt}` }] },
    });
    this.settle({ aborted: false });
  }

  private settle(info: { aborted: boolean }): void {
    this.settledInfo = info;
    this.emit('event', { type: 'agent_settled', aborted: info.aborted });
    if (this.pendingSettled) {
      const pending = this.pendingSettled;
      this.pendingSettled = null;
      clearTimeout(pending.timer);
      pending.resolve(info);
    }
  }

  /** Force an unexpected process exit. */
  crash(): void {
    this.emit('exit', { code: 1, signal: null, unexpected: true });
    if (this.pendingSettled) {
      const pending = this.pendingSettled;
      this.pendingSettled = null;
      clearTimeout(pending.timer);
      pending.reject(new Error('pi process exited (code=1, signal=null)'));
    }
  }
}

interface Harness {
  store: Store;
  pi: FakePi;
  manager: TaskManager;
  notifier: RecordingNotifier;
  metrics: MetricsRegistry;
}

class RecordingNotifier implements Notifier {
  acks: { key: string; text: string }[] = [];
  progress: { key: string; text: string }[] = [];
  results: { key: string; text: string }[] = [];
  errors: { key: string; text: string }[] = [];

  async sendAck(key: string, text: string): Promise<void> {
    this.acks.push({ key, text });
  }
  async sendProgress(key: string, text: string): Promise<void> {
    this.progress.push({ key, text });
  }
  async sendResult(key: string, text: string): Promise<void> {
    this.results.push({ key, text });
  }
  async sendError(key: string, text: string): Promise<void> {
    this.errors.push({ key, text });
  }
}

let dir: string;
let store: Store;
const managers: TaskManager[] = [];

afterEach(() => {
  for (const manager of managers.splice(0)) {
    // Best-effort: nothing is spawned in these tests.
    void manager;
  }
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function makeHarness(
  opts: {
    concurrency?: number;
    piTimeoutMs?: number;
    redactSecrets?: boolean;
    progress?: boolean;
    ttlMs?: number;
  } = {},
): Harness {
  dir = mkdtempSync(join(tmpdir(), 'argus-tm-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const pi = new FakePi();
  const notifier = new RecordingNotifier();
  const metrics = new MetricsRegistry();
  const logger = createLogger({ level: 'fatal', service: 'test', sink: () => undefined });
  const manager = new TaskManager({
    store,
    pi: pi as unknown as ConstructorParameters<typeof TaskManager>[0]['pi'],
    sessions: new SessionManager(opts.ttlMs ?? 600_000),
    notifier,
    metrics,
    logger,
    concurrency: opts.concurrency ?? 1,
    piTimeoutMs: opts.piTimeoutMs ?? 5_000,
    redactSecrets: opts.redactSecrets ?? true,
    progressEnabled: opts.progress ?? false,
  });
  managers.push(manager);
  return { store, pi, manager, notifier, metrics };
}

async function waitForStatus(
  store: Store,
  taskId: string,
  status: string,
  maxMs = 5_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    const task = store.getTask(taskId);
    if (task?.status === status) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`task ${taskId} did not reach status ${status}`);
}

describe('TaskManager: lifecycle', () => {
  it('runs a submitted task to completion with durable records', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'check disk',
      notifyKey: conversation.id,
    });
    expect(task?.status).toBe('queued');

    await waitForStatus(h.store, task!.id, 'completed');
    const done = h.store.getTask(task!.id);
    expect(done?.status).toBe('completed');
    expect(done?.result).toBe('answer to: check disk');
    expect(done?.duration_ms).toBeGreaterThanOrEqual(0);
    expect(done?.pi_session_id).toBeTruthy();

    // Ack + result were reported to the channel.
    expect(h.notifier.acks).toHaveLength(1);
    expect(h.notifier.results).toHaveLength(1);
    expect(h.notifier.results[0]?.text).toBe('answer to: check disk');

    // User + assistant messages persisted (newest first), execution events persisted.
    const messages = h.store.listMessages(conversation.id);
    expect(messages.items.map((m) => m.role)).toEqual(['assistant', 'user']);
    const execution = h.store.listExecutions(task!.id)[0]!;
    const events = h.store.listExecutionEvents(execution.id);
    expect(events.total).toBeGreaterThan(0);

    // Metrics observed.
    const snap = h.metrics.snapshot();
    expect(snap.counters['argus_tasks_total{status="completed"}']).toBe(1);
  });

  it('preserves the requested model when getState supplies none', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'check disk',
      notifyKey: conversation.id,
      model: 'requested-model:1',
      provider: 'ollama',
    });
    await waitForStatus(h.store, task!.id, 'completed');
    const done = h.store.getTask(task!.id);
    expect(done?.model).toBe('requested-model:1');
    expect(h.store.listExecutions(task!.id)[0]?.model).toBe('requested-model:1');
  });

  it('starts a fresh Pi session for every independent request', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'one',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, h.store.listTasks().items[0]!.id, 'completed');
    await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'two',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, h.store.listTasks().items[0]!.id, 'completed');
    expect(h.pi.newSessionCalls).toBe(2);
  });

  it('marks a task failed when the Pi process crashes mid-run', async () => {
    const h = makeHarness();
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'doomed',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'running');
    h.pi.crash();
    await waitForStatus(h.store, task!.id, 'failed');
    const done = h.store.getTask(task!.id);
    expect(done?.error).toContain('exited');
    expect(h.notifier.errors.some((e) => e.text.includes('failed'))).toBe(true);
  });

  it('fails a task when the execution times out and attempts abort', async () => {
    const h = makeHarness({ piTimeoutMs: 60 });
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'slow',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'failed');
    const done = h.store.getTask(task!.id);
    expect(done?.error).toContain('timed out');
    expect(h.pi.abortCalls).toBe(1);
  });

  it('cancels a queued task before it starts', async () => {
    const h = makeHarness();
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'first',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'running');
    const second = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'second',
      notifyKey: conversation.id,
    });
    // Second is queued behind the hanging first task.
    const cancelResult = await h.manager.cancel(second.task!.id, conversation.id);
    expect(cancelResult.ok).toBe(true);
    expect(h.store.getTask(second.task!.id)?.status).toBe('cancelled');
    // Clean up the hanging first task.
    await h.manager.cancel(first.task!.id, conversation.id);
  });

  it('cancels a running task via Pi abort', async () => {
    const h = makeHarness();
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'running thing',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'running');
    const result = await h.manager.cancel(task!.id, conversation.id);
    expect(result.ok).toBe(true);
    expect(h.pi.abortCalls).toBe(1);
    await waitForStatus(h.store, task!.id, 'cancelled');
    expect(h.store.getTask(task!.id)?.status).toBe('cancelled');
  });

  it('recovers interrupted tasks on restart and re-queues queued ones', async () => {
    const h = makeHarness();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const running = h.store.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'was running',
    });
    h.store.transitionTask(running.id, 'running');
    const queued = h.store.createTask({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'was queued',
    });

    // Simulate a fresh process: new manager over the same store.
    const pi = new FakePi();
    const notifier = new RecordingNotifier();
    const manager = new TaskManager({
      store,
      pi: pi as unknown as ConstructorParameters<typeof TaskManager>[0]['pi'],
      sessions: new SessionManager(600_000),
      notifier,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      concurrency: 1,
      piTimeoutMs: 5_000,
      redactSecrets: true,
      progressEnabled: false,
    });
    managers.push(manager);
    manager.start();
    expect(h.store.getTask(running.id)?.status).toBe('interrupted');
    await waitForStatus(h.store, queued.id, 'completed');
  });
});

describe('TaskManager: continuation', () => {
  it('continues on the existing session without resetting it', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'original',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'completed');
    const sessionBefore = h.pi.sessionId;

    const followUp = await h.manager.continueTask(
      {
        conversationId: conversation.id,
        source: 'discord',
        prompt: 'follow up',
        notifyKey: conversation.id,
      },
      first.task!.id,
    );
    expect(followUp.rejection).toBeNull();
    await waitForStatus(h.store, followUp.task!.id, 'completed');
    // No new_session for the continuation, and the same Pi session was used.
    expect(h.pi.newSessionCalls).toBe(1);
    expect(h.pi.sessionId).toBe(sessionBefore);
    expect(h.store.getTask(first.task!.id)?.follow_up_count).toBe(1);
  });

  it('refuses continuation of an expired session and starts fresh with a clear notice', async () => {
    const h = makeHarness({ ttlMs: 1 });
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'original',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'completed');
    await new Promise((resolve) => setTimeout(resolve, 5));

    const followUp = await h.manager.continueTask(
      {
        conversationId: conversation.id,
        source: 'discord',
        prompt: 'late follow up',
        notifyKey: conversation.id,
      },
      first.task!.id,
    );
    expect(
      h.notifier.errors.some((e) => e.text.includes('Continuation') && e.text.includes('expired')),
    ).toBe(true);
    await waitForStatus(h.store, followUp.task!.id, 'completed');
    expect(h.pi.newSessionCalls).toBe(2);
  });

  it('refuses continuation while the original task is still active', async () => {
    const h = makeHarness();
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'busy',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'running');
    const result = await h.manager.continueTask(
      {
        conversationId: conversation.id,
        source: 'discord',
        prompt: 'interrupt?',
        notifyKey: conversation.id,
      },
      first.task!.id,
    );
    expect(result.rejection).toBe('original task still active');
    expect(h.notifier.errors.some((e) => e.text.includes('still active'))).toBe(true);
    await h.manager.cancel(first.task!.id, conversation.id);
  });
});

describe('TaskManager: event persistence and redaction', () => {
  it('persists execution events incrementally and redacts secrets when enabled', async () => {
    const h = makeHarness({ redactSecrets: true });
    h.manager.start();
    h.pi.mode = 'hang';
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'secret check',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'running');
    // Inject an event containing a secret-shaped value mid-run.
    h.pi.emit('event', {
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'api_key=supersecretvalue123' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Settle the run, then verify the stored payload was redacted.
    h.pi.emitRun('secret check');
    await waitForStatus(h.store, task!.id, 'completed');
    const execution = h.store.listExecutions(task!.id)[0]!;
    const events = h.store.listExecutionEvents(execution.id);
    const payloads = events.items.map((e) => e.payload).join('\n');
    expect(payloads).not.toContain('supersecretvalue123');
    expect(payloads).toContain('***redacted');
  });

  it('sends sanitized progress notifications when enabled', async () => {
    const h = makeHarness({ progress: true });
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    h.pi.mode = 'hang';
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'tool run',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'running');
    h.pi.emit('event', {
      type: 'tool_execution_start',
      toolCallId: 'c1',
      toolName: 'bash',
      args: { command: 'rm -rf /' },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.notifier.progress.some((p) => p.text === 'Running tool: bash')).toBe(true);
    // Raw tool arguments must never leak into the channel.
    expect(h.notifier.progress.some((p) => p.text.includes('rm -rf'))).toBe(false);
    await h.manager.cancel(task!.id, conversation.id);
  });
});

describe('TaskManager: previous-conversation context (Phase 9)', () => {
  it('injects bounded history into a fresh dispatch, redacted', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'the cam server is cam-1 with key sk-0123456789abcdef0123456789',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'completed');
    const second = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'which cam server did I mean?',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, second.task!.id, 'completed');
    expect(h.pi.newSessionCalls).toBe(2);
    const secondPrompt = h.pi.promptCalls[1] ?? '';
    expect(secondPrompt).toContain('Previous conversation');
    expect(secondPrompt).toContain('cam-1');
    expect(secondPrompt).toContain('Current request:\nwhich cam server did I mean?');
    // The secret in the earlier prompt is redacted before injection.
    expect(secondPrompt).not.toContain('sk-0123456789abcdef0123456789');
    expect(secondPrompt).toContain('redacted');
  });

  it('does not re-inject history into a live continuation', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const first = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'original',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, first.task!.id, 'completed');
    const followUp = await h.manager.continueTask(
      {
        conversationId: conversation.id,
        source: 'discord',
        prompt: 'follow up',
        notifyKey: conversation.id,
      },
      first.task!.id,
    );
    await waitForStatus(h.store, followUp.task!.id, 'completed');
    expect(h.pi.promptCalls[1]).toBe('follow up');
  });
});

describe('TaskManager: interaction attribution (ADR-0018)', () => {
  it('persists sender attribution on the user message for a channel submit', async () => {
    const h = makeHarness();
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'hello',
      notifyKey: conversation.id,
      senderId: 'user-1',
      senderDisplayName: 'rinchik',
      externalMessageId: 'msg-42',
      sentAt: '2026-12-21T10:00:00.000Z',
    });
    await waitForStatus(h.store, task!.id, 'completed');
    const messages = h.store.listMessages(conversation.id, { limit: 10 }).items;
    const user = messages.find((m) => m.task_id === task!.id && m.role === 'user');
    expect(user).toMatchObject({
      direction: 'inbound',
      kind: 'task',
      sender_id: 'user-1',
      sender_display_name: 'rinchik',
      external_message_id: 'msg-42',
      sent_at: '2026-12-21T10:00:00.000Z',
    });
    const assistant = messages.find((m) => m.role === 'assistant');
    expect(assistant).toMatchObject({ direction: 'outbound', kind: 'result' });
  });
});

describe('TaskManager: per-round usage accounting (R.18)', () => {
  it('sums usage across assistant rounds and preserves cache counts', async () => {
    const h = makeHarness();
    h.pi.mode = 'usage';
    h.manager.start();
    const conversation = h.store.createConversation({
      source: 'discord',
      channelId: 'usage-c1',
      guildId: null,
    });
    const { task } = await h.manager.submit({
      conversationId: conversation.id,
      source: 'discord',
      prompt: 'count me',
      notifyKey: conversation.id,
    });
    await waitForStatus(h.store, task!.id, 'completed');
    const done = h.store.getTask(task!.id);
    expect(done?.input_tokens).toBe(250);
    expect(done?.output_tokens).toBe(60);
    expect(done?.cache_read_tokens).toBe(90);
    expect(done?.cache_write_tokens).toBe(12);
  });
});
