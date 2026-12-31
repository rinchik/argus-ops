import type { AgentEventLike } from './agent-event-wire';

export interface AgentEventSourceLike {
  readonly readyState: number;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}

export type AgentEventConnectionStatus = 'ready_timeout' | 'startup_error' | 'closed';

export class AgentEventConnectionError extends Error {
  constructor(
    public readonly status: AgentEventConnectionStatus,
    message?: string,
  ) {
    super(
      message ??
        (status === 'ready_timeout'
          ? 'Timed out starting the agent session. Please try again.'
          : 'Failed to connect to the agent event stream. Please try again.'),
    );
    this.name = 'AgentEventConnectionError';
  }
}

type Attempt = {
  promise: Promise<void>;
  ready: boolean;
  succeed(): void;
  fail(error: AgentEventConnectionError): void;
};

type Connection = {
  sessionId: string;
  taskId?: string;
  source: AgentEventSourceLike;
  attempt: Attempt;
};

export interface AgentEventConnectionOptions {
  createSource(sessionId: string, taskId?: string): AgentEventSourceLike;
  onEvent(event: AgentEventLike): void;
  shouldMaintain(sessionId: string): boolean;
  readinessTimeoutMs: number;
  reconnectDelayMs: number;
  onUnexpectedError?(error: unknown): void;
}

const EVENT_SOURCE_OPEN = 1;

/** Owns the EventSource, agent-readiness handshake, and passive reconnect. */
export class AgentEventConnection {
  private current: Connection | null = null;
  private retry: {
    sessionId: string;
    taskId?: string;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private retryGeneration = 0;

  constructor(private readonly options: AgentEventConnectionOptions) {}

  close(): void {
    this.stopRetrying();
    if (this.current) this.discard(this.current, new AgentEventConnectionError('closed'));
  }

  maintain(sessionId: string, taskId?: string): void {
    if (!this.options.shouldMaintain(sessionId)) return;
    const retryGeneration = this.retryGeneration;
    void this.ensureConnected(sessionId, taskId).catch((error) => {
      if (retryGeneration !== this.retryGeneration) return;
      if (error instanceof AgentEventConnectionError) {
        if (error.status === 'startup_error') this.stopRetrying();
        else this.scheduleRetry(sessionId, taskId);
      } else {
        this.options.onUnexpectedError?.(error);
      }
    });
  }

  async ensureConnected(sessionId: string, taskId?: string): Promise<void> {
    while (true) {
      let connection = this.current;
      // Keep an already-open connection for this session: reopening
      // on every maintain (pinned after submit, unpinned from the
      // warm effect, pinned again from the mount load) discards the
      // live stream before it delivers. An unpinned maintain
      // (taskId undefined) keeps whatever pin exists, but a
      // *defined* pin must match exactly: an unpinned connection
      // must not swallow a new task's pin, or the stream stays
      // bound to the previous run and replays its answer.
      if (
        connection &&
        connection.sessionId === sessionId &&
        connection.attempt.ready &&
        connection.source.readyState === EVENT_SOURCE_OPEN &&
        (taskId === undefined || connection.taskId === taskId)
      ) {
        return;
      }
      if (
        !connection ||
        connection.sessionId !== sessionId ||
        (taskId !== undefined && connection.taskId !== taskId)
      ) {
        connection = this.open(sessionId, taskId);
      } else if (connection.attempt.ready && connection.source.readyState === EVENT_SOURCE_OPEN) {
        return;
      }

      await connection.attempt.promise;
      if (this.current !== connection) {
        if (this.current?.sessionId === sessionId && this.current?.taskId === taskId) continue;
        throw new AgentEventConnectionError('closed');
      }
      if (connection.source.readyState === EVENT_SOURCE_OPEN) return;

      // A once-ready EventSource may otherwise remain CONNECTING indefinitely.
      this.discard(connection, new AgentEventConnectionError('closed'));
    }
  }

  private open(sessionId: string, taskId?: string): Connection {
    if (this.current) this.discard(this.current, new AgentEventConnectionError('closed'));

    let source: AgentEventSourceLike;
    try {
      source = this.options.createSource(sessionId, taskId);
    } catch (error) {
      throw new AgentEventConnectionError(
        'closed',
        error instanceof Error ? error.message : String(error),
      );
    }

    let settled = false;
    let resolve!: () => void;
    let reject!: (error: AgentEventConnectionError) => void;
    const promise = new Promise<void>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const timeout = setTimeout(() => {
      this.fail(connection, new AgentEventConnectionError('ready_timeout'));
    }, this.options.readinessTimeoutMs);
    const attempt: Attempt = {
      promise,
      ready: false,
      succeed() {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve();
      },
      fail(error) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      },
    };
    const connection: Connection = { sessionId, taskId, source, attempt };
    this.current = connection;

    source.onmessage = (message) => {
      if (this.current !== connection) return;
      let event: AgentEventLike;
      try {
        event = JSON.parse(message.data) as AgentEventLike;
      } catch {
        return;
      }

      if (event.type === 'connected') {
        attempt.ready = true;
        attempt.succeed();
        this.stopRetrying();
      } else if (event.type === 'startup_error') {
        const message = typeof event.errorMessage === 'string' ? event.errorMessage : undefined;
        this.fail(connection, new AgentEventConnectionError('startup_error', message));
        return;
      }
      this.options.onEvent(event);
    };
    source.onerror = () => {
      this.fail(connection, new AgentEventConnectionError('closed'));
    };

    return connection;
  }

  private fail(connection: Connection, error: AgentEventConnectionError): void {
    if (this.current !== connection) return;
    this.discard(connection, error);
    if (error.status === 'startup_error') this.stopRetrying();
    else this.scheduleRetry(connection.sessionId, connection.taskId);
  }

  private discard(connection: Connection, error: AgentEventConnectionError): void {
    connection.attempt.fail(error);
    connection.source.close();
    if (this.current === connection) this.current = null;
  }

  private scheduleRetry(sessionId: string, taskId?: string): void {
    if (!this.options.shouldMaintain(sessionId)) return;
    if (this.retry?.sessionId === sessionId && this.retry?.taskId === taskId) return;
    this.clearRetry();

    const timer = setTimeout(() => {
      if (this.retry?.timer !== timer) return;
      this.retry = null;
      this.maintain(sessionId, taskId);
    }, this.options.reconnectDelayMs);
    this.retry = { sessionId, taskId, timer };
  }

  private stopRetrying(): void {
    this.retryGeneration += 1;
    this.clearRetry();
  }

  private clearRetry(): void {
    if (this.retry) clearTimeout(this.retry.timer);
    this.retry = null;
  }
}
