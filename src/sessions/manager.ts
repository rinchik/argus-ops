/**
 * Session / context management.
 *
 * Persistent conversation history (the database) and the active Pi model
 * context are deliberately separate concerns. This manager only decides
 * whether an existing Pi session may be CONTINUED; it never feeds stored
 * history back into the model.
 *
 * Rules implemented here:
 * - Every independent request starts from a fresh Pi session (the caller
 *   issues new_session before prompting).
 * - A follow-up may continue the session of the corresponding task while
 *   that session is still the process's active session and has not idled
 *   out (configurable TTL).
 * - Once a session expires or the process restarts, continuation is
 *   unavailable and the caller must tell the user so.
 */

export type ContinuationState = 'active' | 'expired' | 'foreign-session' | 'unknown-task';

export interface ActiveSessionRecord {
  readonly taskId: string;
  readonly piSessionId: string;
  readonly lastUsedAt: number;
}

export class SessionManager {
  private active: ActiveSessionRecord | null = null;

  constructor(private readonly idleTtlMs: number) {}

  /** Record that taskId owns the process's current Pi session. */
  activate(taskId: string, piSessionId: string, now = Date.now()): void {
    this.active = { taskId, piSessionId, lastUsedAt: now };
  }

  /** Refresh the idle clock after a continued use. */
  touch(now = Date.now()): void {
    if (this.active) {
      this.active = { ...this.active, lastUsedAt: now };
    }
  }

  /**
   * Decide whether taskId can continue on the current Pi session.
   * currentPiSessionId is the session the Pi process reports right now.
   */
  inspect(taskId: string, currentPiSessionId: string | null, now = Date.now()): ContinuationState {
    if (!this.active || this.active.taskId !== taskId) {
      // Either nothing was ever activated, or another task owns the session.
      return 'unknown-task';
    }
    if (currentPiSessionId === null || currentPiSessionId !== this.active.piSessionId) {
      // The process restarted or the session was reset underneath us.
      return 'foreign-session';
    }
    if (now - this.active.lastUsedAt > this.idleTtlMs) {
      return 'expired';
    }
    return 'active';
  }

  /** Drop all session state (used after a Pi process restart). */
  clear(): void {
    this.active = null;
  }

  /** Test/observability helper. */
  current(): ActiveSessionRecord | null {
    return this.active;
  }
}
