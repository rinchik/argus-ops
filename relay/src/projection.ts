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
  private buffer = '';

  push(event: ProjectedEvent): ProjectedEvent[] {
    if (event.type === 'run.reasoning' || !event.type.startsWith('run.')) {
      return [];
    }
    if (event.type === 'run.delta') {
      const text = typeof event.text === 'string' ? event.text : '';
      if (this.buffer.length + text.length > MAX_BUFFER_CHARS) {
        this.buffer = '';
        return [];
      }
      this.buffer += text;
      return [];
    }
    const flushed: ProjectedEvent[] = [];
    if (this.buffer) {
      flushed.push({ type: 'run.delta', text: this.buffer });
      this.buffer = '';
    }
    flushed.push(event);
    return flushed;
  }

  /** Withhold the uncommitted tail on stop/disconnect. */
  stop(): void {
    this.buffer = '';
  }
}
