import { useEffect, useRef, useState } from 'react';

export interface NativeStreamEvent {
  cursor: number;
  type: string;
  payload: unknown;
}

export interface NativeStreamState {
  readonly events: readonly NativeStreamEvent[];
  readonly busy: boolean;
  readonly lastCursor: number;
  readonly connected: boolean;
  readonly gap: boolean;
}

/**
 * Cursor-replay client for GET /v1/native-sessions/:ref/stream
 * (task 05.3). Reconnects with the last committed cursor so a
 * reload replays exactly once; duplicate cursors are dropped.
 */
export function useNativeStream(ref: string, runId: string | null): NativeStreamState {
  const [state, setState] = useState<NativeStreamState>({
    events: [],
    busy: false,
    lastCursor: 0,
    connected: false,
    gap: false,
  });
  const cursorRef = useRef(0);

  useEffect(() => {
    if (!ref || !runId) return undefined;
    cursorRef.current = 0;
    setState({ events: [], busy: false, lastCursor: 0, connected: false, gap: false });
    let source: EventSource | null = null;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = (): void => {
      if (cancelled) return;
      source = new EventSource(
        `/v1/native-sessions/${encodeURIComponent(ref)}/stream?run=${encodeURIComponent(runId)}&after=${cursorRef.current}`,
        { withCredentials: true },
      );
      source.addEventListener('snapshot', (event: MessageEvent<string>) => {
        const data = JSON.parse(event.data) as { busy: boolean };
        setState((prev) => ({ ...prev, busy: data.busy, connected: true }));
      });
      source.addEventListener('event', (event: MessageEvent<string>) => {
        const data = JSON.parse(event.data) as NativeStreamEvent;
        if (data.cursor <= cursorRef.current) return;
        cursorRef.current = data.cursor;
        setState((prev) => ({ ...prev, events: [...prev.events, data], lastCursor: data.cursor }));
      });
      source.addEventListener('gap', () => setState((prev) => ({ ...prev, gap: true })));
      source.onerror = () => {
        source?.close();
        if (!cancelled) retryTimer = setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      source?.close();
    };
  }, [ref, runId]);

  return state;
}
