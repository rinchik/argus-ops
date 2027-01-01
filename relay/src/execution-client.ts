import { tlsRequest } from './tls-client.js';
import { EventProjector } from './projection.js';

/**
 * Execution client (task 03.5). The relay pushes commands to
 * the worker and fetches spooled events, projecting every
 * event through the X6 safe projection before forwarding.
 */
export interface ExecutionClient {
  /** Typed runner request (task 04.9b); the worker derives the run id from the request id. */
  sendCommand(input: {
    protocolVersion: 1;
    kind: 'request';
    id: string;
    epoch: number;
    op:
      | 'submit'
      | 'abort'
      | 'grant'
      | 'deny'
      | 'clear_queue'
      | 'shutdown'
      | 'discover'
      | 'ssh_probe'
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
      | 'git_checkout';
    sessionId?: string;
    prompt?: string;
    modelId?: string;
    provider?: string;
    thinkingLevel?: string;
    images?: readonly { type: 'image'; data: string; mimeType: string }[];
    entryId?: string;
    includeEntry?: boolean;
    limit?: number;
    before?: string;
    leafId?: string;
    sessionCommand?: Record<string, unknown>;
    runId?: string;
    tool?: string;
    args?: unknown;
    expiresAt?: number;
    alias?: string;
    probe?: 'health' | 'log-tail' | 'command';
    command?: string;
    memoryId?: string;
    text?: string;
    lines?: number;
    handle?: string;
    query?: string;
    patterns?: string[];
    maxMatches?: number;
    toHandle?: string;
    content?: string;
    terminalId?: string;
    cols?: number;
    rows?: number;
    cwd?: string;
    data?: string;
    after?: number;
    taskId?: string;
    dataBase64?: string;
    mediaId?: string;
    repo?: string;
    branch?: string;
  }): Promise<{ status: number; body: string }>;
  fetchEvents(
    runId: string,
    afterCursor?: number,
  ): Promise<{ events: unknown[]; nextCursor: number }>;
  heartbeat(): Promise<{ status: number; body: string }>;
  uploadArtifactChunk(input: {
    transferId: string;
    runId: string;
    epoch: number;
    commandId: string;
    dataBase64: string;
  }): Promise<{ status: number; body: string }>;
  stop(): void;
}

export function createExecutionClient(opts: {
  workerUrl: string;
  certFile?: string;
  keyFile?: string;
  caFile?: string;
}): ExecutionClient {
  const projector = new EventProjector();
  return {
    async sendCommand(input) {
      const { sessionCommand, ...rest } = input;
      return tlsRequest({
        url: `${opts.workerUrl}/commands`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
        body: sessionCommand ? { ...rest, command: sessionCommand } : rest,
      });
    },
    async fetchEvents(runId, afterCursor = 0) {
      const query = `runId=${encodeURIComponent(runId)}&afterCursor=${afterCursor}`;
      const res = await tlsRequest({
        url: `${opts.workerUrl}/events?${query}`,
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
      });
      if (res.status !== 200) return { events: [], nextCursor: afterCursor };
      const parsed = JSON.parse(res.body) as { events?: ProjectedEventLike[]; nextCursor?: number };
      const projected: unknown[] = [];
      for (const event of parsed.events ?? []) {
        projected.push(...projector.push(runId, event));
      }
      return { events: projected, nextCursor: parsed.nextCursor ?? afterCursor };
    },
    async uploadArtifactChunk(input) {
      // Base64 appears only inside the mTLS request body to the
      // worker, never in bridge events (task 05.1a).
      return tlsRequest({
        url: `${opts.workerUrl}/artifacts/chunk`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
        body: input,
      });
    },
    async heartbeat() {
      return tlsRequest({
        url: `${opts.workerUrl}/heartbeat`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
      });
    },
    stop() {
      projector.stop();
    },
  };
}

type ProjectedEventLike = { type: string; [key: string]: unknown };
