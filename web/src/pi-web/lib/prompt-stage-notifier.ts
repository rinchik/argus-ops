/**
 * One completion notification per logical run.
 *
 * A single run can surface completion through several terminal
 * stages (prompt_done, agent_settled, fallback reconciliation).
 * The first stage to claim the run notifies the owner; later
 * stages for the same run are no-ops. A new run always claims
 * afresh, so retries and follow-ups notify normally.
 */
export class PromptStageNotifier {
  private notifiedRunId = -1;

  /** Claim the run and return true exactly once per run id. */
  claim(runId: number): boolean {
    if (this.notifiedRunId === runId) return false;
    this.notifiedRunId = runId;
    return true;
  }

  wasNotified(runId: number): boolean {
    return this.notifiedRunId === runId;
  }
}
