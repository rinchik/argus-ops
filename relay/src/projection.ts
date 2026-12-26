/**
 * Safe event projection (task 03.5, X6). Reasoning and unknown
 * event types are dropped before spooling. Text deltas are
 * buffered and published only as committed text on a terminating
 * or structural event, so a sensitive fragment split across
 * frames is never emitted as a partial tail. On stop/disconnect
 * the buffered tail is withheld (discarded), never published.
 */
export interface ProjectedEvent {
  readonly type: string;
  readonly [key: string]: unknown;
}

const MAX_BUFFER_CHARS = 64_000;

export class EventProjector {
  // Buffers are scoped per run: one run's uncommitted tail must
  // never flush into another run's event stream.
  private readonly buffers = new Map<string, string>();
  private readonly deltaCursor = new Map<string, number>();

  push(runId: string, event: ProjectedEvent): ProjectedEvent[] {
    if (event.type === 'run.reasoning' || !event.type.startsWith('run.')) {
      return [];
    }
    const buffer = this.buffers.get(runId) ?? '';
    if (event.type === 'run.delta') {
      const text = typeof event.text === 'string' ? event.text : '';
      if (typeof event.cursor === 'number') this.deltaCursor.set(runId, event.cursor);
      if (buffer.length + text.length > MAX_BUFFER_CHARS) {
        this.buffers.set(runId, '');
        return [];
      }
      this.buffers.set(runId, buffer + text);
      return [];
    }
    const flushed: ProjectedEvent[] = [];
    if (buffer) {
      flushed.push({
        type: 'run.delta',
        text: buffer,
        ...(this.deltaCursor.has(runId) ? { cursor: this.deltaCursor.get(runId) } : {}),
      });
      this.buffers.set(runId, '');
      this.deltaCursor.delete(runId);
    }
    flushed.push(event);
    return flushed;
  }

  /** Withhold the uncommitted tail for one run on stop/disconnect. */
  stop(runId?: string): void {
    if (runId) {
      this.buffers.delete(runId);
      this.deltaCursor.delete(runId);
    } else {
      this.buffers.clear();
      this.deltaCursor.clear();
    }
  }
}
