import { createHash } from 'node:crypto';
import type { BridgeClient, BridgeCommandRow } from './bridge-client.js';
import type { ExecutionClient } from './execution-client.js';

/**
 * Relay dispatch loop (task 04.9c). Claims durable bridge
 * commands, dispatches them to the worker once (canonical
 * command id preserved), acknowledges only after the worker
 * accepts, and pumps worker events into the bridge by cursor.
 *
 * Safety properties:
 * - Stale-epoch or malformed commands are rejected, never dispatched.
 * - A lost bridge ack is retried from the pending-ack list; the
 *   bridge treats duplicate completion with the same digest as
 *   idempotent, and duplicate worker commands are deduped by the
 *   worker journal.
 * - Worker rejections (403/502/409) leave the command terminally
 *   rejected: an uncertain outcome is never replayed.
 * - Event cursors advance only after the bridge append succeeds;
 *   reconnects resume from the last confirmed cursor and duplicate
 *   appends are idempotent on (runId, cursor).
 */
export interface RelayRuntimeOptions {
  readonly workerId: string;
  readonly epoch: number;
  readonly bridge: BridgeClient;
  readonly execution: ExecutionClient;
  readonly pollIntervalMs?: number;
}

interface PendingAck {
  commandId: string;
  responseDigest: string;
  responseBody: string;
}

export class RelayRuntime {
  private currentEpoch: number;
  private readonly pollIntervalMs: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private stopping = false;
  private readonly cursors = new Map<string, number>();
  private readonly pendingAcks: PendingAck[] = [];
  /** Long commands (manual compact) dispatched in the
   *  background so a following abort_compaction can be
   *  claimed and delivered instead of queueing behind the
   *  summary generation. */
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly options: RelayRuntimeOptions) {
    this.currentEpoch = options.epoch;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
  }

  async register(): Promise<boolean> {
    const res = await this.options.bridge.register(this.options.workerId, this.currentEpoch);
    return res.status === 200;
  }

  /** Adopt a newer fence epoch and re-register (04.9e7b).
   *  Returns true when the epoch changed. */
  async syncEpoch(): Promise<boolean> {
    try {
      const res = await this.options.bridge.currentEpoch();
      if (res.status !== 200) return false;
      const parsed = JSON.parse(res.body) as { epoch?: number };
      if (typeof parsed.epoch !== 'number' || parsed.epoch <= this.currentEpoch) return false;
      this.currentEpoch = parsed.epoch;
      return await this.register();
    } catch {
      return false;
    }
  }

  async start(): Promise<void> {
    // Adopt the live fence epoch before the first
    // registration so a stale configured epoch never
    // rejects startup after restart (09.0c3). Retry while
    // the bridge is still starting: exiting on the first
    // ECONNREFUSED made native startup order-dependent.
    for (;;) {
      try {
        await this.syncEpoch();
        if (await this.register()) break;
      } catch {
        // Bridge not resolvable/up yet; retry on the next pass.
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    // Restart recovery: resume pumping in-flight runs from
    // cursor 0. Duplicate appends are idempotent (409), so
    // ordering and cursors survive a relay restart mid-run.
    try {
      const active = await this.options.bridge.activeRuns(this.options.workerId, this.currentEpoch);
      if (active.status === 200) {
        const parsed = JSON.parse(active.body) as { runIds?: string[] };
        for (const runId of parsed.runIds ?? []) {
          if (!this.cursors.has(runId)) this.cursors.set(runId, 0);
        }
      }
    } catch {
      // Bridge unreachable at startup: ticks will retry.
    }
    this.stopping = false;
    this.schedule();
    // Re-register on an interval so the control plane can
    // distinguish a live relay from a stale configuration
    // (04.9e2). Failures keep the loop alive; the next tick
    // retries naturally.
    this.heartbeatTimer = setInterval(() => {
      void this.register().catch(() => undefined);
    }, 5_000);
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.options.execution.stop();
  }

  private schedule(): void {
    if (this.stopping) return;
    this.timer = setTimeout(
      () => void this.tick().finally(() => this.schedule()),
      this.pollIntervalMs,
    );
  }

  /** One claim/dispatch/pump cycle. Exposed for tests. */
  async tick(): Promise<void> {
    await this.syncEpoch();
    // Retry lost acks first: worker already accepted, so never
    // redispatch; only confirm completion with the bridge.
    for (const pending of [...this.pendingAcks]) {
      const acked = await this.options.bridge.ack(
        pending.commandId,
        this.options.workerId,
        this.currentEpoch,
      );
      if (acked.status === 200 || acked.status === 409) {
        const done = await this.options.bridge.complete(
          pending.commandId,
          this.options.workerId,
          this.currentEpoch,
          pending.responseDigest,
          pending.responseBody,
        );
        if (done.status === 200 || done.status === 409) {
          this.pendingAcks.splice(this.pendingAcks.indexOf(pending), 1);
        }
      }
    }
    try {
      const claimed = await this.options.bridge.claim(this.options.workerId, this.currentEpoch);
      if (claimed.status === 200) {
        const parsed = JSON.parse(claimed.body) as { command?: BridgeCommandRow | null };
        if (parsed.command) {
          if (isCompactCommand(parsed.command)) {
            const promise = this.dispatch(parsed.command).catch(() => undefined);
            this.inFlight.add(promise);
            void promise.finally(() => this.inFlight.delete(promise));
          } else {
            await this.dispatch(parsed.command);
          }
        }
      }
    } catch {
      // Bridge unreachable: keep cursors and pending acks; retry next tick.
    }
    for (const runId of [...this.cursors.keys()]) {
      await this.pump(runId);
    }
  }

  private async dispatch(command: BridgeCommandRow): Promise<void> {
    if (command.epoch !== this.currentEpoch) {
      await this.options.bridge.reject(command.id, this.options.workerId, this.currentEpoch);
      return;
    }
    let request: Record<string, unknown>;
    try {
      request = JSON.parse(command.payload_json) as Record<string, unknown>;
    } catch {
      await this.options.bridge.reject(command.id, this.options.workerId, this.currentEpoch);
      return;
    }
    const input = toExecutionInput(command, request);
    if (!input) {
      await this.options.bridge.reject(command.id, this.options.workerId, this.currentEpoch);
      return;
    }
    let response: { status: number; body: string };
    try {
      response = await this.options.execution.sendCommand(input);
    } catch {
      // Worker unreachable: leave claimed for expiry; never claim
      // the same effect twice. The next claim cycle cannot re-claim
      // a claimed row, so expiry is the recovery path.
      return;
    }
    if (response.status !== 200) {
      // Worker rejected before (or uncertain about) the effect:
      // terminal reject, never replay. Preserve the worker's
      // sanitized error so the owning task reports the actual
      // failure (missing file vs timeout vs rejected) promptly.
      let reason: string | undefined;
      try {
        const parsed = JSON.parse(response.body) as { error?: unknown };
        if (typeof parsed.error === 'string' && parsed.error) reason = parsed.error;
      } catch {
        // Unparseable rejection: bare expired status.
      }
      await this.options.bridge.reject(
        command.id,
        this.options.workerId,
        this.currentEpoch,
        reason,
      );
      return;
    }
    const digest = createHash('sha256').update(response.body, 'utf8').digest('hex');
    this.pendingAcks.push({
      commandId: command.id,
      responseDigest: digest,
      responseBody: response.body,
    });
    if (input.op === 'submit') {
      this.cursors.set(`run-${command.id}`, 0);
    }
    // Confirm completion now; lost acks retry via pendingAcks.
    await this.tickAcksOnly();
  }

  private async tickAcksOnly(): Promise<void> {
    // Reuse the ack-retry pass by running the first part of tick
    // without claiming: simplest is to attempt the latest ack.
    const pending = this.pendingAcks.at(-1);
    if (!pending) return;
    const acked = await this.options.bridge.ack(
      pending.commandId,
      this.options.workerId,
      this.currentEpoch,
    );
    if (acked.status === 200 || acked.status === 409) {
      const done = await this.options.bridge.complete(
        pending.commandId,
        this.options.workerId,
        this.currentEpoch,
        pending.responseDigest,
        pending.responseBody,
      );
      if (done.status === 200 || done.status === 409) {
        this.pendingAcks.splice(this.pendingAcks.indexOf(pending), 1);
      }
    }
  }

  private async pump(runId: string): Promise<void> {
    const afterCursor = this.cursors.get(runId) ?? 0;
    let result: { events: unknown[]; nextCursor: number };
    try {
      result = await this.options.execution.fetchEvents(runId, afterCursor);
    } catch {
      return; // Keep cursor; resume on reconnect.
    }
    for (const event of result.events) {
      const ev = event as { type?: string; cursor?: number };
      if (typeof ev.cursor !== 'number') continue;
      // Thinking deltas are live-only: transient in-memory
      // delivery, never the durable journal (P.4f). Oversized
      // payloads are journaled as metadata only.
      const serialized = JSON.stringify(event);
      const appended = await this.options.bridge.appendEvent({
        runId,
        cursor: ev.cursor,
        type: ev.type ?? 'run.event',
        payloadJson:
          serialized.length > 16_384
            ? JSON.stringify({
                type: ev.type ?? 'run.event',
                runId,
                cursor: ev.cursor,
                truncated: true,
              })
            : serialized,
        epoch: this.currentEpoch,
        ...(ev.type === 'run.thinking' ? { transient: true } : {}),
      });
      if (appended.status === 200 || appended.status === 409) {
        // 409 is a duplicate (same cursor already appended): the
        // cursor still advances — delivery is idempotent.
        if (ev.cursor > (this.cursors.get(runId) ?? 0)) this.cursors.set(runId, ev.cursor);
      } else {
        return; // Do not advance past an unconfirmed event.
      }
    }
    if (result.nextCursor > (this.cursors.get(runId) ?? 0) && result.events.length === 0) {
      this.cursors.set(runId, result.nextCursor);
    }
  }

  /** Test/introspection helper. */
  cursorFor(runId: string): number {
    return this.cursors.get(runId) ?? 0;
  }
}

function isCompactCommand(command: BridgeCommandRow): boolean {
  try {
    const request = JSON.parse(command.payload_json) as Record<string, unknown>;
    const cmd = request['command'] as Record<string, unknown> | undefined;
    return request['op'] === 'session_command' && cmd?.['type'] === 'compact';
  } catch {
    return false;
  }
}

function toExecutionInput(
  command: BridgeCommandRow,
  request: Record<string, unknown>,
): Parameters<ExecutionClient['sendCommand']>[0] | null {
  if (request['op'] === 'submit' && typeof request['prompt'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'submit',
      ...(typeof request['sessionId'] === 'string' ? { sessionId: request['sessionId'] } : {}),
      prompt: request['prompt'],
      ...(typeof request['modelId'] === 'string' ? { modelId: request['modelId'] } : {}),
      ...(typeof request['provider'] === 'string' ? { provider: request['provider'] } : {}),
      ...(typeof request['thinkingLevel'] === 'string'
        ? { thinkingLevel: request['thinkingLevel'] }
        : {}),
      ...(Array.isArray(request['images']) ? { images: request['images'] } : {}),
    };
  }
  if (request['op'] === 'abort' && typeof request['runId'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'abort',
      runId: request['runId'],
    };
  }
  if (
    request['op'] === 'grant' &&
    typeof request['runId'] === 'string' &&
    typeof request['tool'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'grant',
      runId: request['runId'],
      tool: request['tool'],
      args: request['args'] ?? {},
      expiresAt:
        typeof request['expiresAt'] === 'number' ? request['expiresAt'] : Date.now() + 60_000,
    };
  }
  if (
    request['op'] === 'deny' &&
    typeof request['runId'] === 'string' &&
    typeof request['tool'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'deny',
      runId: request['runId'],
      tool: request['tool'],
      args: request['args'] ?? {},
      expiresAt:
        typeof request['expiresAt'] === 'number' ? request['expiresAt'] : Date.now() + 120_000,
    };
  }
  if (request['op'] === 'clear_queue' && typeof request['runId'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'clear_queue',
      runId: request['runId'],
    };
  }
  if (
    request['op'] === 'ssh_probe' &&
    typeof request['alias'] === 'string' &&
    (request['probe'] === 'health' ||
      request['probe'] === 'log-tail' ||
      request['probe'] === 'command')
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'ssh_probe',
      alias: request['alias'],
      probe: request['probe'],
      ...(typeof request['lines'] === 'number' ? { lines: request['lines'] } : {}),
      ...(typeof request['command'] === 'string' ? { command: request['command'] } : {}),
    };
  }
  if (request['op'] === 'new_session') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'new_session',
      ...(typeof request['cwd'] === 'string' ? { cwd: request['cwd'] } : {}),
    };
  }
  if (request['op'] === 'archive_session') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'archive_session',
      sessionId: typeof request['sessionId'] === 'string' ? request['sessionId'] : '',
    };
  }
  if (request['op'] === 'fork_session') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'fork_session',
      sessionId: typeof request['sessionId'] === 'string' ? request['sessionId'] : '',
      ...(typeof request['entryId'] === 'string' ? { entryId: request['entryId'] } : {}),
      ...(typeof request['includeEntry'] === 'boolean'
        ? { includeEntry: request['includeEntry'] }
        : {}),
    };
  }
  if (request['op'] === 'shutdown') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'shutdown',
    };
  }
  if (request['op'] === 'discover') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'discover',
    };
  }
  if (request['op'] === 'list_resources' || request['op'] === 'list_memory') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: request['op'],
    };
  }
  if (request['op'] === 'update_memory') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'update_memory',
      ...(typeof request['memoryId'] === 'string' ? { memoryId: request['memoryId'] } : {}),
      text: typeof request['text'] === 'string' ? request['text'] : '',
    };
  }
  if (request['op'] === 'list_models') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'list_models',
    };
  }
  // Browser file/terminal/media parity (06.1-06.3): forward the
  // worker's typed fields verbatim; the worker re-validates
  // handles, roots and approval state before any effect.
  if (request['op'] === 'file_roots' || request['op'] === 'terminal_active') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: request['op'],
    };
  }
  if (
    (request['op'] === 'file_list' ||
      request['op'] === 'file_read' ||
      request['op'] === 'file_read_bytes' ||
      request['op'] === 'file_remove') &&
    typeof request['handle'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: request['op'],
      handle: request['handle'],
    };
  }
  if (
    (request['op'] === 'file_write_bytes' || request['op'] === 'file_create') &&
    typeof request['handle'] === 'string' &&
    typeof request['data'] === 'string' &&
    (request['op'] !== 'file_create' || typeof request['name'] === 'string')
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: request['op'],
      handle: request['handle'],
      ...(request['op'] === 'file_create' ? { name: request['name'] as string } : {}),
      data: request['data'],
      ...(typeof request['overwrite'] === 'boolean' ? { overwrite: request['overwrite'] } : {}),
    };
  }
  if (
    request['op'] === 'file_write' &&
    typeof request['handle'] === 'string' &&
    typeof request['content'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'file_write',
      handle: request['handle'],
      content: request['content'],
    };
  }
  if (
    request['op'] === 'file_move' &&
    typeof request['handle'] === 'string' &&
    typeof request['toHandle'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'file_move',
      handle: request['handle'],
      toHandle: request['toHandle'],
    };
  }
  if (
    request['op'] === 'terminal_open' &&
    typeof request['terminalId'] === 'string' &&
    typeof request['cwd'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'terminal_open',
      terminalId: request['terminalId'],
      cwd: request['cwd'],
    };
  }
  if (
    request['op'] === 'terminal_input' &&
    typeof request['terminalId'] === 'string' &&
    typeof request['data'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'terminal_input',
      terminalId: request['terminalId'],
      data: request['data'],
    };
  }
  if (
    request['op'] === 'terminal_output' &&
    typeof request['terminalId'] === 'string' &&
    (request['after'] === undefined || typeof request['after'] === 'number')
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'terminal_output',
      terminalId: request['terminalId'],
      ...(typeof request['after'] === 'number' ? { after: request['after'] } : {}),
    };
  }
  if (
    request['op'] === 'terminal_resize' &&
    typeof request['terminalId'] === 'string' &&
    typeof request['cols'] === 'number' &&
    typeof request['rows'] === 'number'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'terminal_resize',
      terminalId: request['terminalId'],
      cols: request['cols'],
      rows: request['rows'],
    };
  }
  if (request['op'] === 'terminal_close' && typeof request['terminalId'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'terminal_close',
      terminalId: request['terminalId'],
    };
  }
  if (
    (request['op'] === 'git_status' ||
      request['op'] === 'git_diff' ||
      request['op'] === 'git_branches') &&
    typeof request['repo'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: request['op'],
      repo: request['repo'],
    };
  }
  if (
    request['op'] === 'git_checkout' &&
    typeof request['repo'] === 'string' &&
    typeof request['branch'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'git_checkout',
      repo: request['repo'],
      branch: request['branch'],
    };
  }
  if (
    request['op'] === 'media_stage' &&
    typeof request['taskId'] === 'string' &&
    typeof request['dataBase64'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'media_stage',
      taskId: request['taskId'],
      dataBase64: request['dataBase64'],
    };
  }
  if (
    request['op'] === 'media_read' &&
    typeof request['taskId'] === 'string' &&
    typeof request['mediaId'] === 'string'
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'media_read',
      taskId: request['taskId'],
      mediaId: request['mediaId'],
    };
  }
  if (request['op'] === 'session_history' && typeof request['sessionId'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'session_history',
      sessionId: request['sessionId'],
      ...(typeof request['limit'] === 'number' ? { limit: request['limit'] } : {}),
      ...(typeof request['before'] === 'string' ? { before: request['before'] } : {}),
      ...(typeof request['leafId'] === 'string' ? { leafId: request['leafId'] } : {}),
    };
  }
  if (request['op'] === 'set_enabled_models' && Array.isArray(request['patterns'])) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'set_enabled_models',
      patterns: (request['patterns'] as unknown[]).filter(
        (p): p is string => typeof p === 'string',
      ),
    };
  }
  if (request['op'] === 'search_history' && typeof request['query'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'search_history',
      query: request['query'],
      ...(typeof request['maxMatches'] === 'number' ? { maxMatches: request['maxMatches'] } : {}),
    };
  }
  if (request['op'] === 'generate_title' && typeof request['sessionId'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'generate_title',
      sessionId: request['sessionId'],
      ...(typeof request['modelId'] === 'string' ? { modelId: request['modelId'] } : {}),
    };
  }
  if (
    request['op'] === 'session_command' &&
    typeof request['sessionId'] === 'string' &&
    typeof request['command'] === 'object' &&
    request['command'] !== null
  ) {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: typeof request['id'] === 'string' ? request['id'] : command.id,
      epoch: typeof request['epoch'] === 'number' ? request['epoch'] : command.epoch,
      op: 'session_command',
      sessionId: request['sessionId'],
      sessionCommand: request['command'] as Record<string, unknown>,
    };
  }
  // Legacy minimal payload { prompt } from the pre-04.9c engine.
  if (typeof request['prompt'] === 'string') {
    return {
      protocolVersion: 1,
      kind: 'request',
      id: command.id,
      epoch: command.epoch,
      op: 'submit',
      prompt: request['prompt'],
    };
  }
  return null;
}
