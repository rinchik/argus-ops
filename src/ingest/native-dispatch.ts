import type { Store } from '../db/store.js';
import type { TaskOperations } from './service.js';

/**
 * Native chat dispatch (task 05.2). Every native turn binds to
 * a mapped native session and is idempotent by key. Native
 * context comes from Pi itself — no 1.x history injection.
 * Work is rejected (503) while the runner is offline or the
 * CLI owns the profile.
 */
export class DispatchError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DispatchError';
  }
}

export type TurnKind = 'steer' | 'follow-up' | 'auxiliary';

export function classifyTurn(input: { activeRun: boolean; auxiliary?: boolean }): TurnKind {
  if (input.auxiliary) return 'auxiliary';
  return input.activeRun ? 'steer' : 'follow-up';
}

export interface NativeDispatchOptions {
  readonly runnerConnected: () => boolean;
  readonly canDispatch: () => boolean;
}

export class NativeDispatch {
  /** In-flight submits by idempotency key, so racing duplicate
   *  requests share one task creation instead of both passing
   *  the durable-key check before either records it. */
  private readonly inflight = new Map<
    string,
    {
      fingerprint: string;
      promise: Promise<{ taskId: string; idempotent: boolean; nativeSessionId: string }>;
    }
  >();

  constructor(
    private readonly store: Store,
    private readonly ops: TaskOperations,
    private readonly options: NativeDispatchOptions,
  ) {}

  async submit(input: {
    nativeSessionRef: string;
    /** May be empty for an attachment-only (image) turn. */
    prompt: string;
    idempotencyKey?: string;
    model?: string;
    provider?: string;
    thinking?: string;
    conversationId?: string;
    attachments?: readonly { id: string; filename: string; mimeType: string; sizeBytes: number }[];
  }): Promise<{ taskId: string; idempotent: boolean; nativeSessionId: string }> {
    if (!this.options.runnerConnected()) {
      throw new DispatchError(503, 'runner is offline');
    }
    if (!this.options.canDispatch()) {
      throw new DispatchError(503, 'profile is not owned by the browser');
    }
    if (!input.prompt && !(input.attachments?.length ?? 0)) {
      throw new DispatchError(400, 'prompt or attachments are required');
    }
    const session = this.store.getNativeSessionByRef(input.nativeSessionRef);
    if (!session) throw new DispatchError(404, 'native session not found');
    // The worker validates the actual file when opening the session.
    // Avoid a separate full-profile discovery call for every turn.
    const attachmentIds = [...(input.attachments ?? []).map((a) => a.id)].sort();
    const fingerprint = [
      session.native_id,
      input.prompt,
      input.provider ?? '',
      input.model ?? '',
      input.thinking ?? '',
      attachmentIds.join(','),
    ].join('\0');
    if (input.idempotencyKey) {
      const existing = this.store.getIdempotentTask(input.idempotencyKey);
      if (existing) {
        // Only reuse the key for the same session, prompt,
        // provider/model, thinking level and attachment set;
        // any difference is a conflict, never another turn's
        // result.
        const prior = this.store.getTask(existing);
        if (
          prior &&
          (prior.pi_session_id !== session.native_id ||
            prior.prompt !== input.prompt ||
            (prior.model ?? null) !== (input.model ?? null) ||
            (prior.provider ?? null) !== (input.provider ?? null) ||
            (prior.thinking_level ?? null) !== (input.thinking ?? null))
        ) {
          throw new DispatchError(409, 'idempotency key already used with a different request');
        }
        // Attachment set must match exactly, including
        // transitions between zero and one attachment; a
        // subset/superset is a different request, not a replay.
        if (prior) {
          const priorAttachments = this.store
            .listAttachmentsForTask(prior.id)
            .map((a) => a.id)
            .sort();
          if (priorAttachments.join(',') !== attachmentIds.join(',')) {
            throw new DispatchError(409, 'idempotency key already used with a different request');
          }
        }
        return { taskId: existing, idempotent: true, nativeSessionId: session.native_id };
      }
      const pending = this.inflight.get(input.idempotencyKey);
      if (pending) {
        if (pending.fingerprint !== fingerprint) {
          throw new DispatchError(409, 'idempotency key already used with a different request');
        }
        const done = await pending.promise;
        return { ...done, idempotent: true };
      }
    }
    const work = (async () => {
      // One durable Argus conversation per native ref, so turns in
      // different native sessions never merge into web-default.
      const conversation =
        this.ops.findConversation('web', `native:${input.nativeSessionRef}`) ??
        this.ops.createConversation({
          source: 'web',
          channelId: `native:${input.nativeSessionRef}`,
          guildId: null,
        });
      const result = await this.ops.submit({
        conversationId: conversation.id,
        source: 'web',
        prompt: input.prompt,
        notifyKey: conversation.id,
        piSessionId: session.native_id,
        model: input.model ?? null,
        provider: input.provider ?? null,
        thinkingLevel: input.thinking ?? null,
        ...(input.attachments ? { attachments: input.attachments } : {}),
      });
      if (!result.task || result.rejection) {
        throw new DispatchError(503, result.rejection ?? 'submission rejected');
      }
      if (input.idempotencyKey) this.store.recordIdempotency(input.idempotencyKey, result.task.id);
      return { taskId: result.task.id, idempotent: false, nativeSessionId: session.native_id };
    })();
    if (input.idempotencyKey) {
      const key = input.idempotencyKey;
      this.inflight.set(key, { fingerprint, promise: work });
      work
        .finally(() => {
          if (this.inflight.get(key)?.promise === work) {
            this.inflight.delete(key);
          }
        })
        .catch(() => undefined);
    }
    return work;
  }
}
