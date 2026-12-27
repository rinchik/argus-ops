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
  readonly thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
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
  newSession?(): Promise<{ sessionId: string }>;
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
