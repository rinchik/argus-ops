// Terminal transport (Argus port). Donor calls map onto the typed
// /v1/native-terminals routes; output is polled from the worker
// ring buffer instead of a donor SSE route.
import { storedAuthHeaders } from '@/argus-api';
export async function terminalRequest(
  path: string,
  options?: RequestInit,
): Promise<{ id?: string; cwd?: string }> {
  const method = options?.method ?? 'GET';
  const body = options?.body ? (JSON.parse(String(options.body)) as Record<string, unknown>) : {};
  let url: string;
  // Honor the caller's cancellation together with the deadline:
  // replacing the signal with a bare timeout silently ignored
  // aborts (e.g. unmounting a terminal tab mid-request).
  const signal = options?.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
    : AbortSignal.timeout(15_000);
  const init: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json', ...storedAuthHeaders() },
    signal,
  };
  const idMatch = path.match(/^\/api\/terminal\/([^/]+)$/);
  if (path === '/api/terminal' && method === 'POST') {
    url = `/v1/native-terminals/${encodeURIComponent(String(body['id'] ?? ''))}/open`;
    init.body = JSON.stringify({ cwd: String(body['cwd'] ?? '') });
  } else if (idMatch && method === 'DELETE') {
    url = `/v1/native-terminals/${encodeURIComponent(idMatch[1]!)}/close`;
    init.method = 'POST';
  } else if (idMatch && method === 'POST') {
    if (body['type'] === 'input') {
      url = `/v1/native-terminals/${encodeURIComponent(idMatch[1]!)}/input`;
      init.body = JSON.stringify({ data: String(body['data'] ?? '') });
    } else if (body['type'] === 'resize') {
      url = `/v1/native-terminals/${encodeURIComponent(idMatch[1]!)}/resize`;
      init.body = JSON.stringify({
        cols: Number(body['cols'] ?? 80),
        rows: Number(body['rows'] ?? 24),
      });
    } else {
      throw new Error(`unsupported terminal request: ${method} ${path}`);
    }
  } else if (idMatch && method === 'GET') {
    const active = await terminalRequestActive();
    if (!active.includes(idMatch[1]!)) throw new Error('terminal not open');
    return { id: idMatch[1] };
  } else {
    throw new Error(`unsupported terminal request: ${method} ${path}`);
  }
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  return data as { id?: string; cwd?: string };
}

async function terminalRequestActive(): Promise<string[]> {
  const response = await fetch('/v1/native-terminals', {
    headers: storedAuthHeaders(),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { active?: string[] };
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return data.active ?? [];
}

export function createTerminalWriter(id: string, onError: (error: Error) => void) {
  let pending = Promise.resolve();
  let stopped = false;
  let bufferedInput: { type: 'input'; data: string } | null = null;
  const enqueue = (body: Record<string, unknown>) => {
    if (stopped) return;
    pending = pending
      .then(async () => {
        if (stopped) return;
        if (body === bufferedInput) bufferedInput = null;
        await terminalRequest(`/api/terminal/${encodeURIComponent(id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      })
      .catch((error: Error) => {
        // Delivery is ambiguous after a network error. Never replay shell input.
        stopped = true;
        onError(error);
      });
  };
  return {
    write(data: string) {
      if (stopped) return;
      for (const chunk of data.match(/[\s\S]{1,32768}/gu) ?? []) {
        if (bufferedInput && bufferedInput.data.length + chunk.length <= 65536)
          bufferedInput.data += chunk;
        else {
          bufferedInput = { type: 'input', data: chunk };
          enqueue(bufferedInput);
        }
      }
    },
    resize(cols: number, rows: number) {
      bufferedInput = null;
      enqueue({ type: 'resize', cols, rows });
    },
    stop() {
      stopped = true;
      bufferedInput = null;
      return pending;
    },
  };
}

export interface TerminalEventSourceLike {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onopen: (() => void) | null;
  onerror: ((event: Event) => void) | null;
  readonly readyState: number;
  close(): void;
}

/** Polls the worker output ring and emits TerminalEvent frames. */
export function createTerminalEventSource(id: string, after?: number): TerminalEventSourceLike {
  let closed = false;
  let cursor = after ?? 0;
  let opened = false;
  const source: TerminalEventSourceLike = {
    onmessage: null,
    onopen: null,
    onerror: null,
    get readyState(): number {
      return closed ? 2 : 1;
    },
    close(): void {
      closed = true;
    },
  };
  const poll = async (): Promise<void> => {
    if (closed) return;
    try {
      const response = await fetch(
        `/v1/native-terminals/${encodeURIComponent(id)}/output?after=${cursor}`,
        { headers: storedAuthHeaders(), signal: AbortSignal.timeout(15_000) },
      );
      if (closed) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as {
        events: Array<{ type: string; data?: string; offset?: number; exitCode?: number }>;
        nextOffset: number;
        exited: boolean;
      };
      if (!opened) {
        opened = true;
        source.onopen?.();
      }
      for (const event of data.events) {
        if (event.type === 'output' && typeof event.data === 'string') {
          source.onmessage?.({
            data: JSON.stringify({
              type: 'output',
              data: event.data,
              offset: event.offset ?? cursor,
            }),
          } as MessageEvent<string>);
        } else if (event.type === 'exit') {
          source.onmessage?.({
            data: JSON.stringify({ type: 'exit', exitCode: event.exitCode ?? -1 }),
          } as MessageEvent<string>);
        }
      }
      cursor = data.nextOffset;
      if (data.exited) {
        closed = true;
        return;
      }
    } catch {
      if (!closed) source.onerror?.(new Event('error'));
    }
    if (!closed) setTimeout(() => void poll(), 250);
  };
  void poll();
  return source;
}
