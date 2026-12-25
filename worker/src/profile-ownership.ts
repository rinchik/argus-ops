import type { RunnerSupervisor } from './supervisor.js';

/**
 * Worker-side ownership gate (task 04.8). The worker accepts
 * work only when the controller journal says `browser` and
 * the cooperative fence is held by the browser owner with a
 * matching nonce. Drain stops the supervised Pi child and
 * reports release only after confirmed close; any interruption
 * leaves the caller to mark ownership uncertain.
 */
export interface JournalSnapshot {
  readonly state: 'released' | 'browser' | 'cli' | 'uncertain';
  readonly epoch: number;
  readonly nonceHash: string | null;
}

export function validateWorkerAccess(
  journal: JournalSnapshot,
  fenceNonceHash: string | null,
): boolean {
  if (journal.state !== 'browser') return false;
  if (!journal.nonceHash || !fenceNonceHash) return false;
  return journal.nonceHash === fenceNonceHash;
}

export async function drainWorker(supervisor: RunnerSupervisor): Promise<boolean> {
  await supervisor.stop(2_000);
  return supervisor.currentState === 'closed';
}
