/**
 * Live event projection (task 03.5, X6, amended for UI streaming).
 * Reasoning events of the legacy `run.reasoning` shape and unknown
 * event types are still dropped before spooling. Live deltas
 * (text, thinking, tool-call construction, tool progress) pass
 * through immediately so the browser renders them as they arrive;
 * they are bridge-journal delivery only and never become durable
 * task output (the control plane filters them in waitForSettled).
 */
export interface ProjectedEvent {
  readonly type: string;
  readonly [key: string]: unknown;
}

const LIVE_TYPES = new Set([
  'run.started',
  'run.message_start',
  'run.message_end',
  'run.delta',
  'run.thinking',
  'run.tool',
  'run.toolcall',
  'run.tool_update',
  'run.extension_ui',
  'run.done',
  'run.error',
  'run.approval_requested',
  'run.aborted',
]);

export class EventProjector {
  push(runId: string, event: ProjectedEvent): ProjectedEvent[] {
    if (event.type === 'run.reasoning' || !LIVE_TYPES.has(event.type)) {
      return [];
    }
    return [event];
  }

  /** Kept for call-site compatibility; live events are not buffered. */
  stop(_runId?: string): void {
    // No-op: nothing is withheld.
  }
}
