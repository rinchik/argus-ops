import { randomUUID } from 'node:crypto';
import type { Store } from '../db/store.js';
import { approvalDigest } from '../approvals/digest.js';
import { TaskError } from '../core/errors.js';
import { enqueueCommand, payloadDigest } from '../bridge/commands.js';
import { pollEvents } from '../bridge/events.js';
import type {
  AvailableModelsResponseData,
  CommandsResponseData,
  NewSessionResponseData,
  PiPromptImage,
  PiSessionEvent,
  PiUsage,
  PromptResponseData,
  StateResponseData,
} from './protocol.js';
import type { PiEngine, PiProcessExitInfo } from './engine.js';

/**
 * Native engine over the bridge journals (task 03.6). This is a
 * pre-ownership synthetic-only path: constructing it without
 * `synthetic: true` throws, and v2 production dispatch still
 * requires the profile gate (04.8). The 1.x PiClient remains
 * available during migration.
 */
export interface NativeEngineOptions {
  readonly store: Store;
  readonly synthetic: boolean;
  readonly runnerConnected: () => boolean;
  readonly commandTtlMs?: number;
  /** Production ownership gate: when provided, synthetic mode is
   *  not required, but dispatch requires the gate to pass (04.9d). */
  readonly canDispatch?: () => boolean;
}

export interface NativeModelCatalogEntry {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly input?: readonly string[];
  readonly thinkingLevels?: readonly string[];
  readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
  readonly available?: boolean;
}

export interface NativeModelCatalog {
  readonly models: readonly NativeModelCatalogEntry[];
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly defaultThinkingLevel?: string;
  readonly enabledModels?: readonly string[];
  readonly packages?: readonly string[];
}

export interface DiscoveredSession {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'error';
  messageCount: number;
  cwd?: string;
  updatedAt?: string;
}

export type DiscoveredSessions = DiscoveredSession[] & { archivedIds?: string[] };

export class NativeEngine implements PiEngine {
  private readonly store: Store;
  private readonly runnerConnected: () => boolean;
  private readonly commandTtlMs: number;
  private activeRunId: string | null = null;
  /** Bridge command id for the active submit run, so a worker
   *  rejection fails the wait immediately instead of stalling
   *  until the 15-minute task timeout (CHAT_CORE_REPAIR C.2). */
  private activeCommandId: string | null = null;
  private generation = 0;
  private readonly listeners = new Map<string, Set<(value: unknown) => void>>();
  private epoch = 1;

  private readonly canDispatch?: () => boolean;
  /** Accumulated text for the active run, emitted as a
   *  synthetic message_end on run.done (04.9e). */
  private accumulatedText = '';

  constructor(options: NativeEngineOptions) {
    if (!options.synthetic && !options.canDispatch) {
      throw new TaskError(
        'synthetic_mode_required',
        'NativeEngine requires synthetic mode or an ownership gate (04.9d)',
      );
    }
    this.store = options.store;
    this.runnerConnected = options.runnerConnected;
    this.commandTtlMs = options.commandTtlMs ?? 60_000;
    this.canDispatch = options.canDispatch;
  }

  getRunnerStatus(): { connected: boolean; synthetic: true } {
    return { connected: this.runnerConnected(), synthetic: true };
  }

  private emit(event: string, value: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(value);
  }

  on(event: 'event', listener: (event: PiSessionEvent) => void): unknown;
  on(event: 'exit', listener: (info: PiProcessExitInfo) => void): unknown;
  on(event: 'ready', listener: (info: { pid: number; restartAttempt: number }) => void): unknown;
  on(event: string, listener: (value: never) => void): unknown {
    const set = this.listeners.get(event) ?? new Set<(value: unknown) => void>();
    set.add(listener as (value: unknown) => void);
    this.listeners.set(event, set);
    return this;
  }

  off(event: 'event', listener: (event: PiSessionEvent) => void): unknown;
  off(event: 'exit', listener: (info: PiProcessExitInfo) => void): unknown;
  off(event: 'ready', listener: (info: { pid: number; restartAttempt: number }) => void): unknown;
  off(event: string, listener: (value: never) => void): unknown {
    this.listeners.get(event)?.delete(listener as (value: unknown) => void);
    return this;
  }

  newSession(): Promise<NewSessionResponseData> {
    this.activeRunId = null;
    return Promise.resolve({ cancelled: false });
  }

  getState(): Promise<StateResponseData> {
    return Promise.resolve({
      sessionId: this.activeRunId ?? undefined,
      isStreaming: this.activeRunId !== null,
    });
  }

  prompt(
    message: string,
    images?: readonly PiPromptImage[],
    options?: {
      sessionId?: string;
      modelId?: string;
      provider?: string;
      taskId?: string;
      thinkingLevel?: string;
    },
  ): Promise<PromptResponseData> {
    try {
      if (!this.runnerConnected()) {
        throw new TaskError('runner_offline', 'runner is disconnected; dispatch is unavailable');
      }
      if (this.canDispatch && !this.canDispatch()) {
        throw new TaskError('ownership_denied', 'profile is not owned by the browser');
      }
      const commandId = randomUUID();
      // Canonical run id: the worker derives run-<commandId>, and
      // the bridge row must carry the same id (04.9c).
      const runId = `run-${commandId}`;
      const epoch = this.store.getProfileOwnership().epoch;
      const result = enqueueCommand(this.store, {
        id: commandId,
        runId,
        op: 'submit',
        payloadJson: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: commandId,
          epoch,
          op: 'submit',
          // No sessionId: the worker starts a fresh session.
          // A supplied id must resolve to an existing session
          // file in the worker; the worker rejects missing ids.
          ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
          ...(options?.modelId ? { modelId: options.modelId } : {}),
          ...(options?.provider ? { provider: options.provider } : {}),
          // Durable task binding for the stream: the browser
          // pins SSE to this task's run instead of the latest.
          ...(options?.taskId ? { taskId: options.taskId } : {}),
          ...(options?.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
          ...(images?.length ? { images } : {}),
          prompt: message,
        }),
        epoch,
        ttlMs: this.commandTtlMs,
      });
      if (result === 'conflict') {
        throw new TaskError('command_conflict', 'duplicate command id with a different body');
      }
      this.activeRunId = runId;
      this.activeCommandId = commandId;
      this.generation += 1;
      return Promise.resolve({ disposition: 'queued' });
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /**
   * Enqueue a typed worker command and await the bridge ack
   * response body (09.0c1). Fails closed on expiry or a
   * missing response; never replays.
   */
  private async dispatchAndAwait(
    op:
      | 'discover'
      | 'new_session'
      | 'archive_session'
      | 'fork_session'
      | 'list_models'
      | 'list_resources'
      | 'list_memory'
      | 'update_memory'
      | 'file_roots'
      | 'file_list'
      | 'file_read'
      | 'file_write'
      | 'file_read_bytes'
      | 'file_write_bytes'
      | 'file_create'
      | 'file_move'
      | 'file_remove'
      | 'terminal_open'
      | 'terminal_input'
      | 'terminal_close'
      | 'terminal_active'
      | 'terminal_output'
      | 'terminal_resize'
      | 'media_stage'
      | 'media_read'
      | 'session_history'
      | 'set_enabled_models'
      | 'search_history'
      | 'generate_title'
      | 'session_command'
      | 'git_status'
      | 'git_diff'
      | 'git_branches'
      | 'git_checkout',
    fields: Record<string, unknown>,
    timeoutMs = 15_000,
    requireOwnership = true,
  ): Promise<Record<string, unknown>> {
    if (!this.runnerConnected()) {
      throw new TaskError('runner_offline', 'runner is disconnected; dispatch is unavailable');
    }
    if (requireOwnership && this.canDispatch && !this.canDispatch()) {
      throw new TaskError('ownership_denied', 'profile is not owned by the browser');
    }
    const commandId = randomUUID();
    const epoch = this.store.getProfileOwnership().epoch;
    enqueueCommand(this.store, {
      id: commandId,
      runId: `run-${commandId}`,
      op,
      payloadJson: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: commandId,
        epoch,
        op,
        ...fields,
      }),
      epoch,
      // The row must outlive the await below: a 300s manual
      // compact enqueued with the 60s default TTL would expire
      // before the relay claimed it.
      ttlMs: Math.max(this.commandTtlMs, timeoutMs + 30_000),
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = this.store.getBridgeCommand(commandId);
      if (row?.status === 'done' && row.response_body) {
        return JSON.parse(row.response_body) as Record<string, unknown>;
      }
      if (row && row.status !== 'pending' && row.status !== 'claimed' && row.status !== 'started') {
        // Expired: the relay rejected the command. Surface the
        // worker's stored reason; a missing session file is a
        // distinct outcome from a timeout or generic rejection.
        if (
          row.error?.includes('session not found') ||
          row.error?.includes('session file not found')
        ) {
          throw new TaskError(
            'session_not_found',
            `worker command ${op} rejected: session not found`,
          );
        }
        throw new TaskError(
          'command_rejected',
          row.error
            ? `worker command ${op} was rejected: ${row.error}`
            : `worker command ${op} was rejected`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new TaskError('command_timeout', `worker command ${op} timed out`);
  }

  /** Worker-discovered Pi sessions (09.0c1). */
  async discoverSessions(): Promise<DiscoveredSessions> {
    const response = await this.dispatchAndAwait('discover', {});
    const sessions = response['sessions'];
    const parsed = (
      Array.isArray(sessions)
        ? sessions.filter(
            (s): s is DiscoveredSession =>
              typeof s === 'object' &&
              s !== null &&
              typeof (s as { id?: unknown }).id === 'string' &&
              typeof (s as { title?: unknown }).title === 'string' &&
              typeof (s as { messageCount?: unknown }).messageCount === 'number',
          )
        : []
    ) as DiscoveredSessions;
    if (Array.isArray(response['archivedIds'])) {
      parsed.archivedIds = response['archivedIds'].filter(
        (id): id is string => typeof id === 'string',
      );
    }
    return parsed;
  }

  /** Worker-authoritative profile model catalog (P.1). Rich
   *  entries come from the worker; legacy string lists are
   *  adapted only when the worker has no profile catalog. */
  async listModelCatalog(): Promise<NativeModelCatalog> {
    const response = await this.dispatchAndAwait('list_models', {}, 15_000, false);
    const raw = response['models'];
    if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'object') {
      const models = (raw as Record<string, unknown>[])
        .filter((m) => typeof m['id'] === 'string' && typeof m['provider'] === 'string')
        .map((m) => ({
          id: m['id'] as string,
          provider: m['provider'] as string,
          ...(typeof m['name'] === 'string' ? { name: m['name'] } : {}),
          ...(typeof m['baseUrl'] === 'string' ? { baseUrl: m['baseUrl'] } : {}),
          ...(typeof m['api'] === 'string' ? { api: m['api'] } : {}),
          ...(typeof m['reasoning'] === 'boolean' ? { reasoning: m['reasoning'] } : {}),
          ...(typeof m['contextWindow'] === 'number' ? { contextWindow: m['contextWindow'] } : {}),
          ...(typeof m['maxTokens'] === 'number' ? { maxTokens: m['maxTokens'] } : {}),
          ...(Array.isArray(m['input'])
            ? { input: m['input'].filter((v): v is string => typeof v === 'string') }
            : {}),
          ...(Array.isArray(m['thinkingLevels'])
            ? {
                thinkingLevels: m['thinkingLevels'].filter(
                  (v): v is string => typeof v === 'string',
                ),
              }
            : {}),
          ...(m['thinkingLevelMap'] &&
          typeof m['thinkingLevelMap'] === 'object' &&
          !Array.isArray(m['thinkingLevelMap'])
            ? { thinkingLevelMap: m['thinkingLevelMap'] as Record<string, string | null> }
            : {}),
          available: m['available'] !== false,
        }));
      return {
        models,
        ...(typeof response['defaultProvider'] === 'string'
          ? { defaultProvider: response['defaultProvider'] }
          : {}),
        ...(typeof response['defaultModel'] === 'string'
          ? { defaultModel: response['defaultModel'] }
          : {}),
        ...(typeof response['defaultThinkingLevel'] === 'string'
          ? { defaultThinkingLevel: response['defaultThinkingLevel'] }
          : {}),
        ...(Array.isArray(response['enabledModels'])
          ? {
              enabledModels: response['enabledModels'].filter(
                (v): v is string => typeof v === 'string',
              ),
            }
          : {}),
        ...(Array.isArray(response['packages'])
          ? { packages: response['packages'].filter((v): v is string => typeof v === 'string') }
          : {}),
      };
    }
    return {
      models: Array.isArray(raw)
        ? raw.filter((m): m is string => typeof m === 'string').map((id) => ({ id, provider: '' }))
        : [],
    };
  }

  /** Legacy ids-only view over listModelCatalog(). */
  async listModels(): Promise<string[]> {
    return (await this.listModelCatalog()).models.map((m) => m.id);
  }

  /** Worker-authoritative resource inventory (09.1a3).
   *  Read-only metadata: no ownership lease is required. */
  async listResources(): Promise<Record<string, unknown>[]> {
    const response = await this.dispatchAndAwait('list_resources', {}, 15_000, false);
    return Array.isArray(response['resources'])
      ? (response['resources'] as Record<string, unknown>[])
      : [];
  }

  /** Worker-authoritative shared memory records (09.1a3). */
  async listMemory(): Promise<{ id: string; text: string; revision: number; updatedAt: string }[]> {
    const response = await this.dispatchAndAwait('list_memory', {}, 15_000, false);
    return Array.isArray(response['records'])
      ? (response['records'] as { id: string; text: string; revision: number; updatedAt: string }[])
      : [];
  }

  /** Append a memory record in the worker's shared store. */
  async updateMemory(
    id: string,
    text: string,
  ): Promise<{ id: string; text: string; revision: number; updatedAt: string }> {
    const response = await this.dispatchAndAwait(
      'update_memory',
      { memoryId: id, text },
      15_000,
      true,
    );
    return response['record'] as { id: string; text: string; revision: number; updatedAt: string };
  }

  /** Worker git reads; mutations are approval-gated in the worker. */
  async gitStatus(repo: string): Promise<string> {
    const response = await this.dispatchAndAwait('git_status', { repo }, 15_000, false);
    return typeof response['status'] === 'string' ? response['status'] : '';
  }

  async gitDiff(repo: string): Promise<string> {
    const response = await this.dispatchAndAwait('git_diff', { repo }, 15_000, false);
    return typeof response['diff'] === 'string' ? response['diff'] : '';
  }

  async gitBranches(repo: string): Promise<string> {
    const response = await this.dispatchAndAwait('git_branches', { repo }, 15_000, false);
    return typeof response['branches'] === 'string' ? response['branches'] : '';
  }

  async gitCheckout(repo: string, branch: string): Promise<string> {
    const response = await this.dispatchAndAwait('git_checkout', { repo, branch }, 15_000, true);
    return typeof response['result'] === 'string' ? response['result'] : '';
  }

  /** Bounded native JSONL history for one session (UI.2a).
   *  Returns null only for a genuinely missing session file;
   *  timeouts and other worker rejections throw so callers can
   *  report the actual failure instead of a misleading 404. */
  async sessionHistory(
    sessionId: string,
    options: { limit?: number; before?: string; leafId?: string } = {},
  ): Promise<Record<string, unknown> | null> {
    try {
      return await this.dispatchAndAwait(
        'session_history',
        {
          sessionId,
          ...(options.limit !== undefined ? { limit: options.limit } : {}),
          ...(options.before !== undefined ? { before: options.before } : {}),
          ...(options.leafId !== undefined ? { leafId: options.leafId } : {}),
        },
        15_000,
        false,
      );
    } catch (error) {
      if (error instanceof TaskError && error.code === 'session_not_found') return null;
      throw error;
    }
  }

  /** Persist the Pi enabledModels pattern list in the
   *  worker (P.2c). Empty removes the key. */
  async setEnabledModels(patterns: string[]): Promise<string[]> {
    const response = await this.dispatchAndAwait('set_enabled_models', { patterns });
    return (response['patterns'] ?? []) as string[];
  }

  /** Bounded search over all worker-visible native session
   *  files (P.4e). Returns snippets only, never file bytes. */
  async searchHistory(
    query: string,
    maxMatches = 50,
  ): Promise<
    {
      sessionId: string;
      entryId: string;
      role: 'user' | 'assistant';
      snippet: string;
      timestamp?: string;
    }[]
  > {
    const response = await this.dispatchAndAwait(
      'search_history',
      { query, maxMatches },
      20_000,
      false,
    );
    return (response['matches'] ?? []) as {
      sessionId: string;
      entryId: string;
      role: 'user' | 'assistant';
      snippet: string;
      timestamp?: string;
    }[];
  }

  /** Fork a session in the worker; returns the fork's new id.
   *  With entryId, only the ancestor path up to that entry (or
   *  including it when includeEntry) is copied. */
  async forkSession(sessionId: string, entryId?: string, includeEntry = false): Promise<string> {
    const response = await this.dispatchAndAwait('fork_session', {
      sessionId,
      ...(entryId ? { entryId } : {}),
      ...(entryId ? { includeEntry } : {}),
    });
    if (typeof response['sessionId'] !== 'string') {
      throw new TaskError('command_rejected', 'worker did not report a fork session id');
    }
    return response['sessionId'];
  }

  /** Archive a native session file in the worker (rename to
   *  a non-.jsonl name; preserved, restorable). Argus history
   *  rows are untouched. Idempotent: alreadyArchived reports
   *  a session whose preserved archived file already exists. */
  async archiveSession(
    sessionId: string,
  ): Promise<{ archived: boolean; alreadyArchived?: boolean }> {
    const response = await this.dispatchAndAwait('archive_session', { sessionId });
    return {
      archived: response['archived'] === true,
      ...(response['alreadyArchived'] === true ? { alreadyArchived: true } : {}),
    };
  }

  /** Create a fresh Pi session via the worker; returns the Pi-issued id.
   *  Spawning/restoring the Pi child after a long turn can
   *  exceed the 15s default, so use the session_command wait. */
  async createSession(cwd?: string): Promise<string> {
    const response = await this.dispatchAndAwait(
      'new_session',
      {
        ...(cwd ? { cwd } : {}),
      },
      60_000,
    );
    if (typeof response['sessionId'] !== 'string') {
      throw new TaskError('command_rejected', 'worker did not report a session id');
    }
    return response['sessionId'];
  }

  /** Generate a native session title with a local model via
   *  the worker (P.4c); creates no conversation entry. With no
   *  modelId the worker selects the most efficient available
   *  local model automatically. */
  async generateTitle(
    sessionId: string,
    modelId?: string,
  ): Promise<{ title: string; model: string; provider?: string }> {
    const response = await this.dispatchAndAwait(
      'generate_title',
      { sessionId, ...(modelId ? { modelId } : {}) },
      70_000,
    );
    if (typeof response['title'] !== 'string' || !response['title']) {
      throw new TaskError('command_rejected', 'worker did not return a title');
    }
    return {
      title: response['title'],
      model: typeof response['model'] === 'string' ? response['model'] : (modelId ?? ''),
      ...(typeof response['provider'] === 'string' ? { provider: response['provider'] } : {}),
    };
  }

  /** Run a named Pi session command in the worker. */
  async sessionCommand(sessionId: string, command: Record<string, unknown>): Promise<unknown> {
    // Compaction summarizes the whole active context with a
    // model call; the default bridge wait would report a
    // slow-but-healthy compact as a timeout. Non-compact
    // commands get most of the 60s bridge TTL: the first Pi
    // spawn / session switch can exceed 15s.
    const timeoutMs = command['type'] === 'compact' ? 300_000 : 45_000;
    const response = await this.dispatchAndAwait(
      'session_command',
      { sessionId, command },
      timeoutMs,
    );
    return response['result'] ?? {};
  }

  // Browser file/terminal/media parity (06.1-06.3). All
  // require browser ownership; the worker enforces roots,
  // lease and (for file mutations) approval.
  async fileRoots(): Promise<
    { name: string; path?: string; handle: string; kind: string; sizeBytes: number | null }[]
  > {
    const response = await this.dispatchAndAwait('file_roots', {});
    return (response['roots'] ?? []) as {
      name: string;
      path?: string;
      handle: string;
      kind: string;
      sizeBytes: number | null;
    }[];
  }
  async fileList(
    handle: string,
  ): Promise<{ name: string; handle: string; kind: string; sizeBytes: number | null }[]> {
    const response = await this.dispatchAndAwait('file_list', { handle });
    return (response['entries'] ?? []) as {
      name: string;
      handle: string;
      kind: string;
      sizeBytes: number | null;
    }[];
  }
  async fileRead(handle: string): Promise<{ handle: string; content: string; sizeBytes: number }> {
    const response = await this.dispatchAndAwait('file_read', { handle });
    return response as unknown as { handle: string; content: string; sizeBytes: number };
  }
  async fileWrite(handle: string, content: string): Promise<void> {
    await this.dispatchAndAwait('file_write', { handle, content });
  }
  async fileReadBytes(
    handle: string,
  ): Promise<{ handle: string; bytes: Buffer; sizeBytes: number }> {
    const response = await this.dispatchAndAwait('file_read_bytes', { handle });
    return {
      handle: response['handle'] as string,
      bytes: Buffer.from(response['data'] as string, 'base64'),
      sizeBytes: response['sizeBytes'] as number,
    };
  }
  async fileWriteBytes(
    handle: string,
    bytes: Buffer,
    opts: { overwrite?: boolean } = {},
  ): Promise<void> {
    await this.dispatchAndAwait('file_write_bytes', {
      handle,
      data: bytes.toString('base64'),
      ...(opts.overwrite !== undefined ? { overwrite: opts.overwrite } : {}),
    });
  }
  async fileCreate(
    parentHandle: string,
    name: string,
    bytes: Buffer,
    opts: { overwrite?: boolean } = {},
  ): Promise<{ handle: string; name: string }> {
    const response = await this.dispatchAndAwait('file_create', {
      handle: parentHandle,
      name,
      data: bytes.toString('base64'),
      ...(opts.overwrite !== undefined ? { overwrite: opts.overwrite } : {}),
    });
    return { handle: response['handle'] as string, name: response['name'] as string };
  }
  async fileMove(handle: string, toHandle: string): Promise<void> {
    await this.dispatchAndAwait('file_move', { handle, toHandle });
  }
  async fileRemove(handle: string): Promise<void> {
    await this.dispatchAndAwait('file_remove', { handle });
  }
  async terminalOpen(id: string, cwd: string): Promise<void> {
    await this.dispatchAndAwait('terminal_open', { terminalId: id, cwd });
  }
  async terminalInput(id: string, data: string): Promise<void> {
    await this.dispatchAndAwait('terminal_input', { terminalId: id, data });
  }
  async terminalClose(id: string): Promise<boolean> {
    const response = await this.dispatchAndAwait('terminal_close', { terminalId: id });
    return response['closed'] === true;
  }
  async terminalActive(): Promise<string[]> {
    const response = await this.dispatchAndAwait('terminal_active', {});
    return Array.isArray(response['active']) ? (response['active'] as string[]) : [];
  }
  async terminalOutput(
    id: string,
    after = 0,
  ): Promise<{ events: unknown[]; nextOffset: number; exited: boolean }> {
    const response = await this.dispatchAndAwait('terminal_output', { terminalId: id, after });
    return response as unknown as { events: unknown[]; nextOffset: number; exited: boolean };
  }
  async terminalResize(id: string, cols: number, rows: number): Promise<void> {
    await this.dispatchAndAwait('terminal_resize', { terminalId: id, cols, rows });
  }
  async mediaStage(
    taskId: string,
    data: Buffer,
  ): Promise<{ id: string; taskId: string; mimeType: string; sizeBytes: number; sha256: string }> {
    const response = await this.dispatchAndAwait('media_stage', {
      taskId,
      dataBase64: data.toString('base64'),
    });
    return response as unknown as {
      id: string;
      taskId: string;
      mimeType: string;
      sizeBytes: number;
      sha256: string;
    };
  }
  async mediaRead(taskId: string, id: string): Promise<{ mimeType: string; data: Buffer }> {
    const response = await this.dispatchAndAwait('media_read', { taskId, mediaId: id });
    const mimeType = response['mimeType'];
    const dataBase64 = response['dataBase64'];
    return {
      mimeType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
      data: Buffer.from(typeof dataBase64 === 'string' ? dataBase64 : '', 'base64'),
    };
  }

  async waitForSettled(timeoutMs: number): Promise<{ aborted: boolean }> {
    const runId = this.activeRunId;
    const commandId = this.activeCommandId;
    const turnGeneration = this.generation;
    if (!runId) return { aborted: false };
    const deadline = Date.now() + timeoutMs;
    let cursor = 0;
    while (Date.now() < deadline) {
      // An old turn's settlement must never satisfy a newer turn:
      // a newer prompt supersedes this wait immediately.
      if (this.activeRunId !== runId || this.generation !== turnGeneration) {
        throw new TaskError('stale_turn', 'settlement belongs to a superseded turn');
      }
      // Fail fast on a terminal bridge rejection (worker 4xx/5xx
      // or TTL expiry): the run can never settle, and waiting
      // until the task timeout strands the single queue.
      if (commandId) {
        const command = this.store.getBridgeCommand(commandId);
        if (command && command.status === 'expired') {
          this.accumulatedText = '';
          if (this.activeRunId === runId) this.activeRunId = null;
          if (this.activeCommandId === commandId) this.activeCommandId = null;
          throw new TaskError(
            'run_rejected',
            command.error
              ? `worker rejected the turn: ${command.error}`
              : 'worker rejected the turn',
          );
        }
      }
      const { events, nextCursor } = pollEvents(this.store, runId, cursor, 200);
      cursor = nextCursor;
      for (const event of events) {
        if (event.type === 'run.error') {
          this.accumulatedText = '';
          if (this.activeRunId === runId) this.activeRunId = null;
          if (this.activeCommandId === commandId) this.activeCommandId = null;
          throw new TaskError('run_error', 'run failed on the worker');
        }
        if (event.type === 'run.delta') {
          const parsed = JSON.parse(event.payload_json) as {
            text?: string;
            phase?: string;
          };
          // Only incremental deltas accumulate; `end` repeats the
          // full block and `start` carries no text.
          if (parsed.phase === undefined || parsed.phase === 'delta') {
            this.accumulatedText += parsed.text ?? '';
          }
          if (parsed.phase !== undefined && parsed.phase !== 'delta') continue;
        }
        if (event.type === 'run.approval_requested') {
          this.requestApproval(event);
        }
        if (event.type === 'run.message_end') {
          // Per-round usage: re-emit so the task manager can
          // sum each assistant round exactly once (R.18).
          // Missing usage stays unknown, never zero.
          try {
            const parsed = JSON.parse(event.payload_json) as {
              usage?: Record<string, unknown>;
            };
            const usage: Record<string, number> = {};
            for (const key of [
              'input',
              'output',
              'cacheRead',
              'cacheWrite',
              'totalTokens',
            ] as const) {
              const value = parsed.usage?.[key];
              if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
            }
            if (Object.keys(usage).length > 0) {
              this.emit('event', { type: 'message_end', usage: usage as PiUsage });
            }
          } catch {
            // Malformed usage payload: ignore, do not fail the turn.
          }
          continue;
        }
        if (event.type === 'run.done') {
          this.emit('event', {
            type: 'message_end',
            message: {
              role: 'assistant',
              content: [{ type: 'text', text: this.accumulatedText }],
            },
          });
          this.accumulatedText = '';
          this.emit('event', mapBridgeEvent(event.type, event.payload_json));
          if (this.activeRunId === runId) this.activeRunId = null;
          if (this.activeCommandId === commandId) this.activeCommandId = null;
          return { aborted: false };
        }
        if (event.type === 'run.aborted') {
          if (this.activeRunId === runId) this.activeRunId = null;
          if (this.activeCommandId === commandId) this.activeCommandId = null;
          return { aborted: true };
        }
        // Live-only stream events (thinking, tool-call construction,
        // progress, extension UI) are for the browser via SSE; they
        // must never become task output or execution events.
        if (
          event.type === 'run.thinking' ||
          event.type === 'run.toolcall' ||
          event.type === 'run.tool_update' ||
          event.type === 'run.extension_ui'
        ) {
          continue;
        }
        this.emit('event', mapBridgeEvent(event.type, event.payload_json));
      }
      if (!this.runnerConnected()) {
        this.accumulatedText = '';
        throw new TaskError('runner_offline', 'runner disconnected during run');
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    this.accumulatedText = '';
    throw new TaskError('run_timeout', 'run did not settle within the timeout');
  }

  /** Record a durable pending approval for a blocked tool
   *  call (04.9e7b). Idempotent per run+digest. */
  private requestApproval(event: { payload_json: string; run_id: string; epoch: number }): void {
    try {
      const payload = JSON.parse(event.payload_json) as { tool?: string; args?: unknown };
      const runId = event.run_id;
      if (!payload.tool || !runId) return;
      const digest = approvalDigest(payload.tool, payload.args ?? {});
      const existing = this.store
        .listApprovalsForRun(runId)
        .some((row) => row.status === 'pending' && row.action_digest === digest);
      if (existing) return;
      this.store.createApprovalWithGrant({
        taskId: null,
        action: payload.tool,
        details: JSON.stringify({ tool: payload.tool, args: payload.args ?? {}, runId }),
        actionDigest: digest,
        epoch: event.epoch,
        runId,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      });
    } catch {
      // Malformed approval event: the gate still denies.
    }
  }

  abort(): Promise<void> {
    if (!this.activeRunId || !this.runnerConnected()) return Promise.resolve();
    const runId = this.activeRunId;
    const epoch = this.store.getProfileOwnership().epoch;
    const send = (op: 'abort' | 'clear_queue') =>
      enqueueCommand(this.store, {
        id: randomUUID(),
        runId,
        op,
        payloadJson: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: randomUUID(),
          epoch,
          op,
          runId,
        }),
        epoch,
        ttlMs: this.commandTtlMs,
      });
    // Clear the Pi pending queue before settling so a queued
    // prompt cannot start after the abort (task 04.7).
    send('clear_queue');
    send('abort');
    return Promise.resolve();
  }

  getCommands(): Promise<CommandsResponseData> {
    return Promise.resolve({ commands: [] });
  }

  /** Model summaries from the worker's authoritative profile
   *  catalog, so capability checks (e.g. image input) see real
   *  declarations instead of an empty list. */
  async getAvailableModels(): Promise<AvailableModelsResponseData> {
    const catalog = await this.listModelCatalog();
    return {
      models: catalog.models.map((m) => ({
        id: m.id,
        provider: m.provider,
        ...(m.name ? { name: m.name } : {}),
        ...(m.api ? { api: m.api } : {}),
        ...(m.reasoning !== undefined ? { reasoning: m.reasoning } : {}),
        ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
        ...(m.maxTokens !== undefined ? { maxTokens: m.maxTokens } : {}),
        ...(m.input ? { input: m.input } : {}),
      })),
    };
  }

  isRunning(): boolean {
    return this.activeRunId !== null;
  }

  completeDigest(response: string): string {
    return payloadDigest(response);
  }
}

function mapBridgeEvent(type: string, payloadJson: string): PiSessionEvent {
  let parsed: { text?: string } = {};
  try {
    parsed = JSON.parse(payloadJson) as typeof parsed;
  } catch {
    parsed = {};
  }
  switch (type) {
    case 'run.started':
      return { type: 'session.started' };
    case 'run.delta':
      return {
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: parsed.text ?? '' },
      };
    case 'run.done':
      return { type: 'agent_settled' };
    case 'run.aborted':
      return { type: 'agent_settled' };
    default:
      return { type };
  }
}
