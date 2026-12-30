import type { RunEvent } from '@argus/runner-protocol';

/**
 * Pi process abstraction (task 03.2). The scaffold ships only a
 * deterministic fake; real child-process spawning lands in a
 * later card behind this interface. Nothing here listens or
 * spawns on import.
 */
/** A validated, bounded turn routed to the Pi process (task 04.9b). */
export interface WorkerTurn {
  readonly runId: string;
  readonly sessionId?: string;
  readonly prompt: string;
  readonly modelId?: string;
  /** Explicit provider for modelId; never derived by splitting modelId. */
  readonly provider?: string;
  readonly thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  readonly images?: readonly { type: 'image'; data: string; mimeType: string }[];
  readonly epoch: number;
}

export interface SubmitOutcome {
  readonly disposition: 'started' | 'queued' | 'handled';
  readonly sessionId?: string;
}

export interface PiProcess {
  readonly id: string;
  submitTurn(turn: WorkerTurn): Promise<SubmitOutcome>;
  abort(runId: string): void;
  clearQueue?(runId: string): void;
  /** Create a fresh Pi session; returns the Pi-issued id. */
  newSession?(cwd?: string): Promise<{ sessionId: string }>;
  /** Run a named, validated Pi session command (get_state,
   *  compact, steer, navigate validation, ...). Rejects for
   *  unknown or unsupported commands; never simulates. */
  sessionCommand?(sessionId: string, command: Record<string, unknown>): Promise<unknown>;
  /** Session Pi currently has loaded, or null. Archive guards
   *  use this to avoid renaming a file mid-turn. */
  getActiveSessionId?(): string | null;
  onEvent(listener: (event: RunEvent) => void): () => void;
}

export class FakePiProcess implements PiProcess {
  readonly id: string;
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private readonly active = new Set<string>();

  constructor(id = 'fake-pi') {
    this.id = id;
  }

  submitTurn(turn: WorkerTurn): Promise<SubmitOutcome> {
    this.active.add(turn.runId);
    const emit = (event: RunEvent): void => {
      for (const listener of this.listeners) listener(event);
    };
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId: turn.runId,
      cursor: 1,
      epoch: turn.epoch,
      type: 'run.started',
      sessionId: turn.sessionId ?? 'session-synthetic-1',
    });
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId: turn.runId,
      cursor: 2,
      epoch: turn.epoch,
      type: 'run.delta',
      text: 'Fake Pi reply.',
    });
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId: turn.runId,
      cursor: 3,
      epoch: turn.epoch,
      type: 'run.done',
    });
    return Promise.resolve({
      disposition: 'started',
      sessionId: turn.sessionId ?? 'session-synthetic-1',
    });
  }

  abort(runId: string): void {
    this.active.delete(runId);
  }

  async sessionCommand(sessionId: string, command: Record<string, unknown>): Promise<unknown> {
    switch (String(command['type'] ?? '')) {
      case 'get_state':
        return {
          sessionId,
          isStreaming: false,
          isPromptRunning: false,
          thinkingLevel: 'medium',
          autoCompactionEnabled: true,
        };
      case 'get_commands':
        return { commands: [] };
      case 'get_tree':
        return { tree: [], leafId: null };
      case 'get_stats':
      case 'get_session_stats':
        return { sessionId, messageCount: 0, tokens: { input: 0, output: 0 } };
      case 'get_available_models':
        return { models: [] };
      case 'get_available_thinking_levels':
        return { levels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'] };
      case 'abort':
        return { ok: true };
      case 'clear_queue':
        return { steering: [], followUp: [] };
      case 'abort_bash':
        return { ok: true };
      case 'abort_retry':
        return { ok: true };
      case 'compact':
        return { summary: 'synthetic compaction', firstKeptEntryId: null };
      case 'set_thinking_level':
        return { ok: true, level: command['level'] };
      case 'cycle_model':
        return null;
      case 'cycle_thinking_level':
        return { level: 'medium' };
      case 'set_model':
        return { provider: command['provider'] ?? 'synthetic-local', id: command['modelId'] };
      case 'set_steering_mode':
      case 'set_follow_up_mode':
      case 'set_auto_compaction':
      case 'set_auto_retry':
      case 'set_session_name':
        return { ok: true };
      case 'navigate_tree':
        return { leafId: command['entryId'], validated: true };
      case 'get_tools':
        return {
          tools: [
            { name: 'read', description: 'Read a file', active: true },
            { name: 'bash', description: 'Run a shell command', active: true },
            { name: 'edit', description: 'Edit a file', active: true },
            { name: 'write', description: 'Write a file', active: true },
          ],
        };
      case 'set_tools':
        return {
          ok: true,
          persisted: true,
          appliedOnNextStart: true,
          toolNames: command['toolNames'],
        };
      case 'new_session':
        return { sessionId: 'session-synthetic-new' };
      default:
        throw new Error(`unknown session command: ${String(command['type'] ?? '')}`);
    }
  }

  isActive(runId: string): boolean {
    return this.active.has(runId);
  }

  onEvent(listener: (event: RunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
