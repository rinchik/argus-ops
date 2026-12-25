import type { RunEvent } from '@argus/runner-protocol';

/**
 * Pi process abstraction (task 03.2). The scaffold ships only a
 * deterministic fake; real child-process spawning lands in a
 * later card behind this interface. Nothing here listens or
 * spawns on import.
 */
export interface PiProcess {
  readonly id: string;
  start(runId: string): void;
  abort(runId: string): void;
  onEvent(listener: (event: RunEvent) => void): () => void;
}

export class FakePiProcess implements PiProcess {
  readonly id: string;
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private readonly active = new Set<string>();

  constructor(id = 'fake-pi') {
    this.id = id;
  }

  start(runId: string): void {
    this.active.add(runId);
    const emit = (event: RunEvent): void => {
      for (const listener of this.listeners) listener(event);
    };
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId,
      cursor: 1,
      epoch: 0,
      type: 'run.started',
      sessionId: 'session-synthetic-1',
    });
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId,
      cursor: 2,
      epoch: 0,
      type: 'run.delta',
      text: 'Fake Pi reply.',
    });
    emit({
      protocolVersion: 1,
      kind: 'event',
      runId,
      cursor: 3,
      epoch: 0,
      type: 'run.done',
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
