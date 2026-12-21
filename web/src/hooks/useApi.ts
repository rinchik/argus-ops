import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError } from '../api/client.js';

export interface UseApiState<T> {
  data: T | null;
  loading: boolean;
  error: ApiError | Error | null;
  refresh: () => void;
}

/** Fetch-once (or on dependency change) hook with explicit states. */
export function useApi<T>(loader: () => Promise<T>, deps: readonly unknown[] = []): UseApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [generation, setGeneration] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loaderRef
      .current()
      .then((value) => {
        if (!cancelled) {
          setData(value);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, generation]);

  const refresh = useCallback(() => setGeneration((g) => g + 1), []);
  return { data, loading, error, refresh };
}

/**
 * Live updates: prefer SSE snapshots (/v1/stream), fall back to polling
 * when EventSource errors or is unavailable (e.g. a bearer token is
 * configured, which EventSource cannot send). No new infrastructure.
 */
export function useLiveSnapshot(onSnapshot: (data: unknown) => void, pollMs = 5000): void {
  const callbackRef = useRef(onSnapshot);
  callbackRef.current = onSnapshot;
  useEffect(() => {
    if (typeof EventSource === 'undefined') {
      const id = setInterval(() => {
        void fetch('/v1/overview')
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data) callbackRef.current(data);
          })
          .catch(() => undefined);
      }, pollMs);
      return () => clearInterval(id);
    }
    const source = new EventSource('/v1/stream');
    let fallback: ReturnType<typeof setInterval> | null = null;
    source.addEventListener('snapshot', (event) => {
      if (!('data' in event) || typeof event.data !== 'string') return;
      try {
        callbackRef.current(JSON.parse(event.data));
      } catch {
        /* malformed snapshot: ignore */
      }
    });
    source.onerror = () => {
      if (!fallback) {
        fallback = setInterval(() => {
          void fetch('/v1/overview')
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data) callbackRef.current(data);
            })
            .catch(() => undefined);
        }, pollMs);
      }
    };
    return () => {
      source.close();
      if (fallback) clearInterval(fallback);
    };
  }, [pollMs]);
}
