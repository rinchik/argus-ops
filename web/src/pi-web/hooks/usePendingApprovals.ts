import { useCallback, useEffect, useRef, useState } from 'react';
import { decideApproval, listPendingApprovals, type PendingApproval } from '@/argus-api';

/**
 * Polls durable pending approvals while the chat is mounted.
 * The worker gate holds a blocked tool call until a decision;
 * this is the owner's resolution surface for that wait.
 */
export function usePendingApprovals(): {
  pending: PendingApproval[];
  decide: (id: string, decision: 'approved' | 'denied') => Promise<void>;
} {
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      try {
        const items = (await listPendingApprovals()).filter(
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
  }, []);

  const decide = useCallback(async (id: string, decision: 'approved' | 'denied') => {
    await decideApproval(id, decision);
    setPending((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return { pending, decide };
}
