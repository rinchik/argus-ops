import { useCallback, useEffect, useRef, useState } from 'react';
import { decideApproval, listPendingApprovals, type PendingApproval } from '@/argus-api';

/**
 * Polls durable pending approvals for the visible session only.
 * The worker gate holds a blocked tool call until a decision;
 * this is the owner's resolution surface for that wait. The
 * server resolves the opaque browser ref to the native Pi
 * session id from trusted run/task state. A null session (new
 * unsaved chat) never polls the unfiltered list, and a session
 * switch clears the list immediately so a banner from another
 * conversation can never be acted on. A failed decision only
 * re-polls when the session that raised it is still visible,
 * so a late error after navigation cannot overwrite the new
 * session's approvals.
 */
export function usePendingApprovals(sessionId?: string | null): {
  pending: PendingApproval[];
  decide: (id: string, decision: 'approved' | 'denied') => Promise<void>;
} {
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const mounted = useRef(true);
  const inFlight = useRef(new Set<string>());
  const sessionRef = useRef<string | null | undefined>(sessionId);

  useEffect(() => {
    mounted.current = true;
    sessionRef.current = sessionId;
    // No stale banner across navigation: drop the previous
    // session's approvals before the first scoped poll lands.
    setPending([]);
    if (!sessionId) return undefined;
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      try {
        const items = (await listPendingApprovals(sessionId)).filter(
          (a) => !a.expires_at || new Date(a.expires_at).getTime() > Date.now(),
        );
        if (!cancelled && mounted.current) setPending(items);
      } catch {
        // Transient fetch failure: keep the last known set.
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      cancelled = true;
      mounted.current = false;
      clearInterval(timer);
    };
  }, [sessionId]);

  const decide = useCallback(
    async (id: string, decision: 'approved' | 'denied') => {
      // One decision per approval: concurrent clicks (double
      // Enter, poll repaint) must not issue a second decision.
      if (inFlight.current.has(id)) return;
      inFlight.current.add(id);
      const decidedFor = sessionId;
      try {
        await decideApproval(id, decision);
        if (mounted.current) setPending((prev) => prev.filter((a) => a.id !== id));
      } catch (error) {
        // Keep the banner and surface the failure to the caller;
        // re-poll so an expired/decided-elsewhere row disappears
        // instead of offering a stale decision — but only if the
        // session that raised the decision is still visible.
        if (mounted.current && sessionRef.current === decidedFor && decidedFor) {
          try {
            const items = (await listPendingApprovals(decidedFor)).filter(
              (a) => !a.expires_at || new Date(a.expires_at).getTime() > Date.now(),
            );
            if (sessionRef.current === decidedFor) setPending(items);
          } catch {
            // Keep the last known set; the error is surfaced.
          }
        }
        throw error;
      } finally {
        inFlight.current.delete(id);
      }
    },
    [sessionId],
  );

  return { pending, decide };
}
