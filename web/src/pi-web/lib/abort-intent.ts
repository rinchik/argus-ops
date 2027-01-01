/**
 * Stop intent binding. A Stop pressed before the submit
 * acknowledgment arrives must cancel only the send it was
 * pressed for — never a later distinct send. Intents are
 * keyed by the originating prompt run and, once known, the
 * session; a rejection, settlement, or a newer send clears
 * or supersedes the intent.
 */
export interface AbortIntent {
  readonly promptRunId: number;
  /** Null while the session id for the in-flight send is
   *  not yet bound; the run id alone discriminates then. */
  readonly sessionId: string | null;
}

export function recordAbortIntent(
  existing: AbortIntent | null,
  promptRunId: number,
  sessionId: string | null,
): AbortIntent {
  // Stop twice for the same send: keep the first intent.
  if (existing?.promptRunId === promptRunId) return existing;
  return { promptRunId, sessionId };
}

export function abortIntentMatches(
  intent: AbortIntent | null,
  promptRunId: number,
  sessionId: string | null,
): boolean {
  if (!intent || intent.promptRunId !== promptRunId) return false;
  return intent.sessionId === null || intent.sessionId === sessionId;
}

/** Consume an intent at acknowledgment: cancel only on an
 *  exact run/session match; always clear so a stale intent
 *  can never leak into the next send. */
export function consumeAbortIntent(
  intent: AbortIntent | null,
  promptRunId: number,
  sessionId: string | null,
): boolean {
  return abortIntentMatches(intent, promptRunId, sessionId);
}

/** Clear a ref's intent when it belongs to the given run.
 *  Kept as a helper: the hook's flow analysis narrows the ref
 *  after the send branches, so direct reads in the catch can
 *  degrade to never. */
export function clearAbortIntentForRun(
  ref: { current: AbortIntent | null },
  promptRunId: number,
): void {
  if (ref.current?.promptRunId === promptRunId) ref.current = null;
}
