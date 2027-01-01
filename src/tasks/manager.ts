import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type { AttachmentRef, Notifier } from '../core/types.js';
import { isImageMime, sanitizeFilename, type MediaStore } from '../media/store.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { redactText, redactValue } from '../logging/redact.js';
import type { ExecutionRow, Store, TaskRow } from '../db/store.js';
import { isTerminal, type TaskStatus } from '../domain/task.js';
import type { PiEngine } from '../pi/engine.js';
import {
  finalAssistantText,
  imageBlocksOf,
  streamErrorOf,
  toolExecutionStartInfo,
  usageOf,
  type ExtractedImage,
} from '../pi/events.js';
import type { PiPromptImage, PiSessionEvent, PiUsage } from '../pi/protocol.js';
import type { SessionManager } from '../sessions/manager.js';
import { TaskQueue } from './queue.js';
import {
  buildContextBlock,
  DEFAULT_CONTEXT_MAX_BYTES,
  DEFAULT_CONTEXT_MESSAGES,
} from './context.js';

/**
 * Task lifecycle orchestration.
 *
 * Owns the path from "user asked something" to "durable, auditable outcome":
 * durable queue -> fresh/continued Pi session -> streamed execution with
 * incremental event persistence -> terminal state + channel notification.
 *
 * Baseline constraint: a single long-lived Pi process means executions run
 * one at a time. Concurrency is a constant 1 (single Pi process); the queue
 * never runs executions in parallel regardless.
 * but executions are serialized through the one process (see docs/roadmap.md
 * for the multi-process plan).
 */

export interface TaskManagerOptions {
  readonly store: Store;
  readonly pi: PiEngine;
  readonly sessions: SessionManager;
  readonly notifier: Notifier;
  readonly metrics: MetricsRegistry;
  readonly logger: Logger;
  readonly concurrency: number;
  readonly piTimeoutMs: number;
  readonly redactSecrets: boolean;
  readonly progressEnabled: boolean;
  /** Phase 9 history injection; 0 disables (history-free dispatch). */
  readonly contextMessages?: number;
  /** Native engine: Pi owns session+context; no reset, no
   *  transcript reinjection (04.9e5a). */
  readonly native?: boolean;
  readonly contextMaxBytes?: number;
  /** Phase 10 media store; required to dispatch tasks with attachments. */
  readonly mediaStore?: MediaStore;
  /** Pi workdir; non-image attachments are copied under it per task. */
  readonly workdir?: string;
}

export interface SubmitInput {
  readonly conversationId: string;
  readonly source: string;
  readonly prompt: string;
  /** Routing key passed to the notifier (conversation id in the baseline). */
  readonly notifyKey: string;
  // Attribution for the persisted user message (Phase 1 / ADR-0018).
  // Channel-supplied; absent for non-channel submissions.
  readonly senderId?: string | null;
  readonly senderDisplayName?: string | null;
  readonly externalMessageId?: string | null;
  readonly sentAt?: string | null;
  /** Native binding: Pi session + selected model (04.9e5a). */
  readonly piSessionId?: string | null;
  readonly model?: string | null;
  /** Explicit provider for model; never derived by splitting model. */
  readonly provider?: string | null;
  readonly thinkingLevel?: string | null;
  /** Stored attachment refs (Phase 10); metadata is recorded on submit. */
  readonly attachments?: readonly AttachmentRef[];
}

export interface SubmitResult {
  readonly task: TaskRow | null;
  /** Set when the request could not be processed as submitted. */
  readonly rejection: string | null;
}

export interface CancelResult {
  readonly ok: boolean;
  readonly reason: string | null;
}

interface ActiveExecution {
  readonly task: TaskRow;
  readonly execution: ExecutionRow;
  readonly startedAtMs: number;
  finalText: string | null;
  lastError: string | null;
  usage: PiUsage | null;
  cancelRequested: boolean;
  shutdownRequested: boolean;
  eventCount: number;
  /** Images extracted from assistant/tool-result blocks (Phase 11). */
  images: ExtractedImage[];
}

/** Deep-clone a value, replacing image base64 payloads with a marker
 *  so durable execution events never hold raw image bytes. */
function scrubImageData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(scrubImageData) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (
        key === 'data' &&
        typeof entry === 'string' &&
        ((value as { type?: unknown }).type === 'image' || 'media_type' in value)
      ) {
        out[key] = '[image data omitted]';
      } else {
        out[key] = scrubImageData(entry);
      }
    }
    return out as T;
  }
  return value;
}

export class TaskManager {
  private readonly queue: TaskQueue;
  /** task id -> original task id for continuation requests (session reuse). */
  private readonly continuations = new Map<string, string>();
  private active: ActiveExecution | null = null;
  private started = false;

  constructor(private readonly opts: TaskManagerOptions) {
    this.queue = new TaskQueue({ concurrency: opts.concurrency });
    if (opts.concurrency > 1) {
      opts.logger.warn(
        { concurrency: opts.concurrency },
        'task concurrency > 1: baseline runs a single Pi process, so executions are serialized',
      );
    }
  }

  /** Wire process-level listeners and re-enqueue durable queued tasks. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const recovery = this.opts.store.recoverAfterRestart();
    for (const taskId of recovery.requeued) {
      this.queue.enqueue(taskId);
    }
    if (recovery.interrupted.length > 0 || recovery.requeued.length > 0) {
      this.opts.logger.info(
        { interrupted: recovery.interrupted, requeued: recovery.requeued },
        'restart recovery applied',
      );
    }
    this.opts.pi.on('exit', (info) => {
      if (info.unexpected) {
        this.opts.sessions.clear();
        this.updateProcessGauges();
      }
    });
    this.opts.pi.on('ready', () => {
      this.updateProcessGauges();
    });
    this.updateQueueGauges();
    this.updateProcessGauges();
    this.dispatch();
  }

  /** Accept a new independent request: durable task, fresh session. */
  // eslint-disable-next-line @typescript-eslint/require-await -- async by contract; all steps are synchronous enqueues
  async submit(input: SubmitInput): Promise<SubmitResult> {
    const task = this.opts.store.createTask({
      conversationId: input.conversationId,
      source: input.source,
      prompt: input.prompt,
      piSessionId: input.piSessionId ?? null,
      model: input.model ?? null,
      provider: input.provider ?? null,
      thinkingLevel: input.thinkingLevel ?? null,
    });
    const userMessage = this.opts.store.appendMessage({
      conversationId: input.conversationId,
      taskId: task.id,
      role: 'user',
      content: input.prompt,
      senderId: input.senderId,
      senderDisplayName: input.senderDisplayName,
      externalMessageId: input.externalMessageId,
      sentAt: input.sentAt,
    });
    this.recordAttachments(userMessage.id, task.id, input);
    this.opts.metrics.incCounter('argus_messages_total', { source: input.source });
    this.opts.metrics.incCounter('argus_tasks_total', { status: 'queued' });
    this.queue.enqueue(task.id);
    this.updateQueueGauges();
    this.notifySafe(() =>
      this.opts.notifier.sendAck(input.notifyKey, `Task ${task.id} accepted and queued.`),
    );
    this.dispatch();
    return { task, rejection: null };
  }

  /**
   * Continue an existing task's conversation on its Pi session when the
   * session is still valid. Otherwise report that continuation is
   * unavailable and start a fresh task.
   */
  async continueTask(input: SubmitInput, originalTaskId: string): Promise<SubmitResult> {
    const original = this.opts.store.getTask(originalTaskId);
    if (!original) {
      return { task: null, rejection: `task ${originalTaskId} not found` };
    }
    if (original.status === 'running' || original.status === 'queued') {
      this.notifySafe(() =>
        this.opts.notifier.sendError(
          input.notifyKey,
          `Task ${originalTaskId} is still active; wait for it to finish or abort it first.`,
        ),
      );
      return { task: null, rejection: 'original task still active' };
    }

    let canContinue = false;
    try {
      const state = await this.opts.pi.getState();
      const continuation = this.opts.sessions.inspect(originalTaskId, state.sessionId ?? null);
      canContinue = continuation === 'active';
      if (!canContinue) {
        const explanation =
          continuation === 'expired'
            ? 'its session expired (idle too long)'
            : continuation === 'foreign-session'
              ? 'the agent process restarted since that task'
              : 'that task has no active session';
        this.notifySafe(() =>
          this.opts.notifier.sendError(
            input.notifyKey,
            `Continuation of task ${originalTaskId} is unavailable: ${explanation}. Starting a fresh request instead.`,
          ),
        );
      }
    } catch (err) {
      this.opts.logger.debug(
        { err: err instanceof Error ? err.message : String(err) },
        'pi state unavailable while checking continuation',
      );
      this.notifySafe(() =>
        this.opts.notifier.sendError(
          input.notifyKey,
          `Continuation of task ${originalTaskId} is unavailable: the agent process is not responding. Starting a fresh request instead.`,
        ),
      );
    }

    if (canContinue) {
      this.opts.sessions.touch();
      const task = this.opts.store.createTask({
        conversationId: input.conversationId,
        source: input.source,
        prompt: input.prompt,
      });
      const userMessage = this.opts.store.appendMessage({
        conversationId: input.conversationId,
        taskId: task.id,
        role: 'user',
        content: input.prompt,
        senderId: input.senderId,
        senderDisplayName: input.senderDisplayName,
        externalMessageId: input.externalMessageId,
        sentAt: input.sentAt,
      });
      this.recordAttachments(userMessage.id, task.id, input);
      this.opts.store.incrementFollowUpCount(original.id);
      this.continuations.set(task.id, original.id);
      this.opts.metrics.incCounter('argus_messages_total', { source: input.source });
      this.opts.metrics.incCounter('argus_tasks_total', { status: 'queued' });
      this.queue.enqueue(task.id);
      this.updateQueueGauges();
      this.notifySafe(() =>
        this.opts.notifier.sendAck(
          input.notifyKey,
          `Continuing task ${originalTaskId} as ${task.id}.`,
        ),
      );
      this.dispatch();
      return { task, rejection: null };
    }
    return this.submit(input);
  }

  /** Cancel a task: immediately if queued, via Pi abort if running. */
  async cancel(taskId: string, notifyKey: string | null): Promise<CancelResult> {
    const task = this.opts.store.getTask(taskId);
    if (!task) return { ok: false, reason: 'task not found' };
    if (isTerminal(task.status)) {
      return { ok: false, reason: `task already ${task.status}` };
    }
    if (task.status === 'queued') {
      this.queue.remove(taskId);
      this.opts.store.transitionTask(taskId, 'cancelled', { reason: 'cancelled while queued' });
      this.opts.metrics.incCounter('argus_tasks_total', { status: 'cancelled' });
      this.updateQueueGauges();
      if (notifyKey) {
        this.notifySafe(() =>
          this.opts.notifier.sendError(notifyKey, `Task ${taskId} cancelled before it started.`),
        );
      }
      return { ok: true, reason: null };
    }
    // running
    const active = this.active;
    if (active && active.task.id === taskId) {
      active.cancelRequested = true;
      try {
        await this.opts.pi.abort();
      } catch (err) {
        this.opts.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'abort command failed during cancel',
        );
      }
      return { ok: true, reason: null };
    }
    return { ok: false, reason: 'task is marked running but has no active execution' };
  }

  /** Graceful shutdown: abort any active execution so it finalizes as interrupted. */
  async stop(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.shutdownRequested = true;
    active.cancelRequested = true;
    try {
      await this.opts.pi.abort();
    } catch {
      // Best effort; the settled/exit path finalizes either way.
    }
    // Give the running execution a bounded window to finalize durably.
    const deadline = Date.now() + 10_000;
    while (this.active && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  // --- internals -----------------------------------------------------------------

  private dispatch(): void {
    if (this.active) return; // single Pi process: one execution at a time
    const taskId = this.queue.dequeue();
    if (taskId === null) return;
    const task = this.opts.store.getTask(taskId);
    if (!task || task.status !== 'queued') {
      // Stale queue entry (e.g. cancelled between enqueue and dispatch).
      this.queue.finish(taskId);
      this.updateQueueGauges();
      this.dispatch();
      return;
    }
    void this.execute(task);
  }

  private async execute(task: TaskRow): Promise<void> {
    const opts = this.opts;
    const startedAtMs = Date.now();
    let execution: ExecutionRow | null = null;
    let onEvent: ((event: PiSessionEvent) => void) | null = null;

    // Synchronous by design: every step is a durable store write or a
    // fire-and-forget notification; nothing here needs to await.
    const finish = (
      status: TaskStatus,
      patch: { result?: string | null; error?: string | null; reason: string },
    ): void => {
      const durationMs = Date.now() - startedAtMs;
      const usage = this.active?.usage ?? null;
      opts.store.transitionTask(task.id, status, {
        result: patch.result ?? null,
        error: patch.error ?? null,
        finished_at: new Date().toISOString(),
        duration_ms: durationMs,
        input_tokens: usage?.input ?? null,
        output_tokens: usage?.output ?? null,
        cache_read_tokens: usage?.cacheRead ?? null,
        cache_write_tokens: usage?.cacheWrite ?? null,
        reason: patch.reason,
      });
      if (execution) {
        opts.store.finishExecution(execution.id, executionStatusFor(status), {
          durationMs,
          usage: usage
            ? {
                input: usage.input ?? 0,
                output: usage.output ?? 0,
                cacheRead: usage.cacheRead ?? 0,
                cacheWrite: usage.cacheWrite ?? 0,
              }
            : undefined,
          error: patch.error ?? null,
        });
      }
      let resultMessageId: number | null = null;
      if (status === 'completed' && patch.result) {
        resultMessageId = opts.store.appendMessage({
          conversationId: task.conversation_id,
          taskId: task.id,
          role: 'assistant',
          content: patch.result,
        }).id;
      }
      const resultAttachments =
        status === 'completed' && resultMessageId !== null
          ? this.storeResultImages(task, resultMessageId)
          : [];
      opts.metrics.incCounter('argus_tasks_total', { status });
      opts.metrics.observeDuration('argus_execution_duration_seconds', durationMs, { status });
      this.active = null;
      this.queue.finish(task.id);
      this.updateQueueGauges();
      this.updateProcessGauges();
      if (status === 'completed') {
        const result = patch.result ?? '';
        this.notifySafe(() =>
          resultAttachments.length > 0 && opts.notifier.sendMedia
            ? opts.notifier.sendMedia(task.conversation_id, result, resultAttachments)
            : opts.notifier.sendResult(task.conversation_id, result),
        );
      } else if (status === 'cancelled') {
        this.notifySafe(() =>
          opts.notifier.sendError(task.conversation_id, `Task ${task.id} cancelled.`),
        );
      } else {
        this.notifySafe(() =>
          opts.notifier.sendError(
            task.conversation_id,
            `Task ${task.id} ${status}: ${patch.error ?? 'unknown error'}`,
          ),
        );
      }
      this.dispatch();
    };

    try {
      // 1. Session policy: every independent request resets the Pi session;
      //    continuation requests reuse the original task's active session.
      const continuationOf = this.continuations.get(task.id);
      if (this.opts.native) {
        // Native sessions are selected by the browser and
        // reopened by Pi; never reset or reinject history.
        this.opts.sessions.touch();
      } else if (continuationOf) {
        this.opts.sessions.touch();
      } else {
        const sessionResult = await opts.pi.newSession();
        if (sessionResult.cancelled) {
          finish('failed', {
            error: 'new_session was cancelled by an extension',
            reason: 'session reset cancelled',
          });
          return;
        }
      }
      const state = await opts.pi.getState();
      const piSessionId = this.opts.native
        ? (task.pi_session_id ?? state.sessionId ?? null)
        : (state.sessionId ?? null);
      opts.store.transitionTask(task.id, 'running', {
        started_at: new Date().toISOString(),
        pi_session_id: piSessionId,
        // Preserve the requested model: the native engine's
        // getState() supplies none, so falling back to it
        // erased the executing model from the task record.
        model: task.model ?? state.model?.id ?? null,
        reason: 'dispatched',
      });
      execution = opts.store.createExecution(task.id, {
        piSessionId,
        model: task.model ?? state.model?.id ?? null,
      });
      this.active = {
        task,
        execution,
        startedAtMs,
        finalText: null,
        lastError: null,
        usage: null,
        cancelRequested: false,
        shutdownRequested: false,
        eventCount: 0,
        images: [],
      };
      if (!continuationOf) {
        opts.sessions.activate(task.id, piSessionId ?? '');
      }
      this.continuations.delete(task.id);
      this.updateProcessGauges();

      // 2. Stream events into durable storage incrementally.
      onEvent = (event) => this.onExecutionEvent(event);
      opts.pi.on('event', onEvent);

      // 3. Prompt and wait for settlement. Fresh sessions only: rebuild
      // bounded history from SQLite (Phase 9); live continuations keep
      // the Pi session's own context and are never re-injected.
      const prepared = await this.prepareAttachments(task, task.model ?? state.model?.id ?? null);
      if (prepared.error) {
        finish('failed', { error: prepared.error, reason: 'attachment' });
        return;
      }
      const prompt =
        this.opts.native || continuationOf
          ? prepared.prompt
          : this.withContext(task, prepared.prompt);
      const { disposition } = await opts.pi.prompt(prompt, prepared.images, {
        sessionId: task.pi_session_id ?? undefined,
        modelId: task.model ?? undefined,
        provider: task.provider ?? undefined,
        taskId: task.id,
        thinkingLevel: task.thinking_level ?? undefined,
      });
      if (disposition === 'handled') {
        this.detachEvent(onEvent);
        finish('failed', {
          error: 'prompt was handled by an extension command; no agent run started',
          reason: 'disposition handled',
        });
        return;
      }
      const settled = await opts.pi.waitForSettled(opts.piTimeoutMs);
      this.detachEvent(onEvent);

      // 4. Classify the outcome.
      const active = this.active;
      if (active?.shutdownRequested) {
        finish('interrupted', { error: 'application shutting down', reason: 'graceful shutdown' });
        return;
      }
      if (active?.cancelRequested || settled.aborted) {
        finish('cancelled', { reason: active?.cancelRequested ? 'user cancelled' : 'run aborted' });
        return;
      }
      if (active?.finalText) {
        finish('completed', { result: active.finalText, reason: 'agent settled with response' });
        return;
      }
      finish('failed', {
        error: active?.lastError ?? 'agent settled without producing a response',
        reason: 'no response',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (onEvent) this.detachEvent(onEvent);
      const timedOut = /timed out waiting for agent_settled/.test(message);
      if (timedOut) {
        try {
          await opts.pi.abort();
        } catch {
          // Best effort.
        }
      }
      if (this.active?.shutdownRequested) {
        finish('interrupted', { error: message, reason: 'graceful shutdown' });
      } else if (timedOut) {
        finish('failed', {
          error: `execution timed out after ${opts.piTimeoutMs}ms`,
          reason: 'timeout',
        });
      } else {
        finish('failed', { error: message, reason: 'execution error' });
      }
    }
  }

  /**
   * Prepend bounded, redacted, same-conversation history to a fresh
   * dispatch. Returns the bare prompt when context is disabled, empty,
   * or the history load fails (a failed load must not fail the task).
   */
  /** Store images extracted during the active execution as attachments
   *  of the assistant result message (Phase 11). Best-effort per image:
   *  a store failure drops that image, never the text result. */
  private storeResultImages(task: TaskRow, messageId: number): AttachmentRef[] {
    const images = this.active?.images ?? [];
    if (images.length === 0 || !this.opts.mediaStore) return [];
    const refs: AttachmentRef[] = [];
    for (const [index, image] of images.entries()) {
      try {
        const stored = this.opts.mediaStore.save(
          Buffer.from(image.data, 'base64'),
          `result-image-${index + 1}`,
          task.source,
        );
        this.opts.store.createAttachment({
          id: stored.id,
          messageId,
          taskId: task.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          source: task.source,
        });
        refs.push({
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        });
      } catch (err) {
        this.opts.logger.warn(
          { err: err instanceof Error ? err.message : String(err), taskId: task.id },
          'failed to store result image; delivering text only',
        );
      }
    }
    return refs;
  }

  /** Record attachment metadata for a submitted task's user message.
   *  Best-effort: a duplicate or bad ref must not lose the task itself.
   *  Upload rows are bound in place; a content id already bound to a
   *  different task gets its own per-task row, so repeated bytes on
   *  multiple turns each dispatch correctly. */
  private recordAttachments(messageId: number, taskId: string, input: SubmitInput): void {
    for (const attachment of input.attachments ?? []) {
      try {
        if (this.opts.store.bindAttachment(attachment.id, messageId, taskId)) continue;
        this.opts.store.createAttachment({
          id: attachment.id,
          messageId,
          taskId,
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          sha256: attachment.id.replace(/\.[^.]+$/, ''),
          source: input.source,
        });
      } catch (err) {
        this.opts.logger.warn(
          { err: err instanceof Error ? err.message : String(err), taskId },
          'failed to record attachment metadata',
        );
      }
    }
  }

  /** Resolve a task's stored attachments for dispatch (Phase 10).
   *  Images go inline via Pi's `images` field (vision-declared models
   *  only); other files are copied to a task-scoped workdir directory
   *  and named in the prompt. Returns an error string to fail the task. */
  private async prepareAttachments(
    task: TaskRow,
    modelId: string | null,
  ): Promise<{
    prompt: string;
    images?: readonly PiPromptImage[];
    error?: string;
  }> {
    const rows = this.opts.store.listAttachmentsForTask(task.id);
    if (rows.length === 0) return { prompt: task.prompt };
    if (!this.opts.mediaStore) {
      return {
        prompt: task.prompt,
        error: 'attachments received but media storage is not configured',
      };
    }
    const images: PiPromptImage[] = [];
    const fileNotes: string[] = [];
    for (const row of rows) {
      const read = this.opts.mediaStore.read(row.id);
      if (!read)
        return {
          prompt: task.prompt,
          error: `attachment ${row.id} is missing from the media store`,
        };
      if (isImageMime(row.mime_type)) {
        images.push({
          type: 'image',
          data: read.data.toString('base64'),
          mimeType: read.mimeType,
        });
      } else if (this.opts.native) {
        // Native turns run in the worker, which cannot see the
        // control-plane workdir. Small text attachments are
        // inlined into the prompt; binary/oversized ones fail
        // honestly instead of pointing at an unreachable path.
        if (read.data.length > 20_000 || read.data.includes(0)) {
          return {
            prompt: task.prompt,
            error: `attachment ${row.filename} is binary or over 20KB; native turns accept images or small text files`,
          };
        }
        fileNotes.push(
          `--- attached file: ${sanitizeFilename(row.filename)} (${read.mimeType}, ${read.data.length} bytes) ---\n${read.data.toString('utf8')}`,
        );
      } else {
        if (!this.opts.workdir) {
          return {
            prompt: task.prompt,
            error: 'non-image attachments need a configured Pi workdir',
          };
        }
        const dir = join(this.opts.workdir, 'attachments', task.id);
        mkdirSync(dir, { recursive: true });
        const dest = join(dir, sanitizeFilename(row.filename));
        writeFileSync(dest, read.data);
        fileNotes.push(`- ${dest} (${read.mimeType}, ${read.data.length} bytes)`);
      }
    }
    if (images.length > 0 && modelId && typeof this.opts.pi.getAvailableModels === 'function') {
      try {
        const { models } = await this.opts.pi.getAvailableModels();
        const model = models.find((m) => m.id === modelId);
        if (model && !(model.input ?? []).includes('image')) {
          return {
            prompt: task.prompt,
            error: `model ${modelId} does not declare image input; declare "input": ["text", "image"] for vision models`,
          };
        }
      } catch (err) {
        this.opts.logger.debug(
          { err: err instanceof Error ? err.message : String(err) },
          'model capability lookup failed; sending images anyway',
        );
      }
    }
    // No invented caption: an image-only turn keeps an empty
    // prompt and relies on Pi's images field (Pi normalises
    // and resizes images itself). Small text attachments are
    // still inlined below, since Pi has no other way to see them.
    let prompt = task.prompt;
    if (fileNotes.length > 0) {
      prompt +=
        prompt.trim().length > 0
          ? this.opts.native
            ? `\n\nAttached file contents:\n${fileNotes.join('\n')}`
            : `\n\nAttached files (inspect with read/bash; do not execute):\n${fileNotes.join('\n')}`
          : `Attached file contents:\n${fileNotes.join('\n')}`;
    }
    return { prompt, ...(images.length > 0 ? { images } : {}) };
  }

  private withContext(task: TaskRow, basePrompt: string = task.prompt): string {
    const maxMessages = this.opts.contextMessages ?? DEFAULT_CONTEXT_MESSAGES;
    const maxBytes = this.opts.contextMaxBytes ?? DEFAULT_CONTEXT_MAX_BYTES;
    if (maxMessages <= 0 || maxBytes <= 0) return basePrompt;
    try {
      // Fetch more than the budget so kind-filtering in the builder does
      // not starve the block with command/ack noise.
      const page = this.opts.store.listMessages(task.conversation_id, {
        limit: Math.max(50, maxMessages * 4),
      });
      const messages = this.opts.redactSecrets
        ? page.items.map((m) => ({ ...m, content: redactText(m.content) }))
        : page.items;
      const block = buildContextBlock(messages, {
        currentTaskId: task.id,
        maxMessages,
        maxBytes,
      });
      if (!block) return basePrompt;
      this.opts.logger.debug(
        { taskId: task.id, conversationId: task.conversation_id },
        'fresh dispatch rebuilt from stored conversation history',
      );
      return `${block}\n\nCurrent request:\n${basePrompt}`;
    } catch (err) {
      this.opts.logger.warn(
        { err: err instanceof Error ? err.message : String(err), taskId: task.id },
        'context history load failed; dispatching without history',
      );
      return basePrompt;
    }
  }

  private onExecutionEvent(event: PiSessionEvent): void {
    const active = this.active;
    if (!active) return;
    active.eventCount += 1;

    // Persist the structured event incrementally, redacted when enabled.
    // Image base64 is scrubbed from the durable payload: bytes live in
    // the media store, never in execution_events.
    const payload = scrubImageData(this.opts.redactSecrets ? redactValue(event) : event);
    try {
      this.opts.store.appendExecutionEvent(active.execution.id, event.type, payload);
    } catch (err) {
      this.opts.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'failed to persist execution event',
      );
    }

    // Track extractable outcomes.
    const text = finalAssistantText(event);
    if (text) active.finalText = text;
    active.images.push(...imageBlocksOf(event));
    const usage = usageOf(event);
    if (usage) {
      // Sum per-round usage; each message_end counts once.
      const prev = active.usage;
      active.usage = prev
        ? {
            input: (prev.input ?? 0) + (usage.input ?? 0),
            output: (prev.output ?? 0) + (usage.output ?? 0),
            cacheRead: (prev.cacheRead ?? 0) + (usage.cacheRead ?? 0),
            cacheWrite: (prev.cacheWrite ?? 0) + (usage.cacheWrite ?? 0),
            ...(prev.totalTokens !== undefined || usage.totalTokens !== undefined
              ? { totalTokens: (prev.totalTokens ?? 0) + (usage.totalTokens ?? 0) }
              : {}),
          }
        : usage;
    }
    const streamError = streamErrorOf(event);
    if (streamError) active.lastError = streamError;

    // Optional, sanitized progress reporting. Never raw output or reasoning.
    const toolStart = toolExecutionStartInfo(event);
    if (toolStart && this.opts.progressEnabled) {
      this.notifySafe(() =>
        this.opts.notifier.sendProgress(
          active.task.conversation_id,
          `Running tool: ${toolStart.toolName}`,
        ),
      );
    }
  }

  private detachEvent(listener: (event: PiSessionEvent) => void): void {
    this.opts.pi.off('event', listener);
  }

  private notifySafe(fn: () => Promise<void>): void {
    fn().catch((err: unknown) => {
      this.opts.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'notifier delivery failed (task flow continues)',
      );
    });
  }

  private updateQueueGauges(): void {
    this.opts.metrics.setGauge('argus_queue_depth', this.queue.pending());
    this.opts.metrics.setGauge('argus_running_tasks', this.active ? 1 : 0);
  }

  private updateProcessGauges(): void {
    this.opts.metrics.setGauge('argus_pi_process_running', this.opts.pi.isRunning() ? 1 : 0);
  }
}

function executionStatusFor(status: TaskStatus): ExecutionRow['status'] {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    case 'interrupted':
      return 'interrupted';
    default:
      return 'failed';
  }
}
