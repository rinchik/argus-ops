/**
 * One completion notification per logical run.
 *
 * A single run can surface completion through several terminal
 * stages (prompt_done, agent_settled, fallback reconciliation).
 * The first stage to claim the run notifies the owner; later
 * stages for the same run are no-ops — including a delayed frame
 * from an older run that arrives after a newer run has already
 * claimed. A new run always claims afresh, so retries and
 * follow-ups notify normally.
 */
export class PromptStageNotifier {
  private readonly notifiedRunIds = new Set<number>();

  /** Claim the run and return true exactly once per run id. */
  claim(runId: number): boolean {
    if (this.notifiedRunIds.has(runId)) return false;
    this.notifiedRunIds.add(runId);
    // Bound memory across long sessions: run ids are monotonic,
    // so evicting the oldest entries cannot resurrect a live run.
    if (this.notifiedRunIds.size > 64) {
      const oldest = this.notifiedRunIds.values().next().value;
      if (oldest !== undefined) this.notifiedRunIds.delete(oldest);
    }
    return true;
  }

  wasNotified(runId: number): boolean {
    return this.notifiedRunIds.has(runId);
  }
}
