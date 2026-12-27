import type {
  NativeMessage,
  NativeModel,
  NativeProject,
  NativeResource,
  NativeSession,
  NativeTool,
} from './native-types.js';

export interface NativeSessionSummary {
  ref: string;
  title: string | null;
  projectScope: string | null;
  busy: boolean;
  messageCount: number | null;
  createdAt: string;
  updatedAt: string;
}
import type {
  Analytics,
  Approval,
  AuditEntry,
  Conversation,
  Execution,
  ExecutionEvent,
  Message,
  Overview,
  Page,
  QueryValue,
  ResourceInventory,
  Task,
} from './types.js';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Same-origin fetch wrapper for the read-only /v1 API.
 * No login: the API is loopback-only and the optional bearer token
 * (disabled by default) is only sent when one has been stored locally
 * by the operator. Never sends credentials anywhere else.
 */
export function apiToken(): string | null {
  try {
    return localStorage.getItem('argus.apiToken');
  } catch {
    return null;
  }
}

/**
 * v2 browser auth (task 02.2): the session cookie carries identity
 * (credentials: 'include'); the CSRF token is kept in memory only,
 * never in localStorage. When a CSRF token is held, the legacy
 * bearer token is not sent.
 */
let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function authHeaders(): Record<string, string> {
  if (csrfToken) return { 'x-csrf-token': csrfToken };
  const token = apiToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface SessionStatus {
  mode: 'legacy' | 'v2';
  authenticated: boolean;
  csrfToken?: string;
}

export async function sessionStatus(): Promise<SessionStatus> {
  const response = await fetch('/v1/auth/status', { credentials: 'include' });
  if (!response.ok) return { mode: 'legacy', authenticated: false };
  const status = (await response.json()) as SessionStatus;
  if (status.mode === 'v2' && status.authenticated && status.csrfToken) {
    setCsrfToken(status.csrfToken);
  }
  return status;
}

export async function login(password: string): Promise<boolean> {
  const response = await fetch('/v1/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) return false;
  const body = (await response.json()) as { ok: boolean; csrfToken?: string };
  if (body.ok && body.csrfToken) setCsrfToken(body.csrfToken);
  return body.ok;
}

export async function logout(): Promise<void> {
  await fetch('/v1/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
  }).catch(() => undefined);
  setCsrfToken(null);
}

export function buildUrl(path: string, query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

export async function apiFetch<T>(
  path: string,
  query: Record<string, QueryValue> = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders() };
  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), { headers, credentials: 'include' });
  } catch (err) {
    throw new ApiError(
      0,
      'network_error',
      err instanceof Error ? err.message : 'network request failed',
    );
  }
  if (!response.ok) {
    let code = 'http_error';
    let message = `request failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } };
      if (body.error?.code) code = body.error.code;
      if (body.error?.message) message = body.error.message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, code, message);
  }
  return (await response.json()) as T;
}

export const api = {
  health: () => apiFetch<{ status: string; uptime_seconds: number }>('/v1/health'),
  ready: () => apiFetch<{ ready: boolean; checks: Record<string, string> }>('/v1/ready'),
  overview: () => apiFetch<Overview>('/v1/overview'),
  tasks: (query: Record<string, QueryValue> = {}) => apiFetch<Page<Task>>('/v1/tasks', query),
  task: (id: string) =>
    apiFetch<{
      task: Task;
      executions: Execution[];
      status_history: unknown[];
      approvals: Approval[];
    }>(`/v1/tasks/${id}`),
  taskEvents: (id: string, query: Record<string, QueryValue> = {}) =>
    apiFetch<{ execution_id: string } & Page<ExecutionEvent>>(`/v1/tasks/${id}/events`, query),
  conversations: (query: Record<string, QueryValue> = {}) =>
    apiFetch<Page<Conversation>>('/v1/conversations', query),
  messages: (id: string, query: Record<string, QueryValue> = {}) =>
    apiFetch<Page<Message>>(`/v1/conversations/${id}/messages`, query),
  executions: (query: Record<string, QueryValue> = {}) =>
    apiFetch<Page<Execution>>('/v1/executions', query),
  execution: (id: string) =>
    apiFetch<{
      execution: Execution;
      task: Task;
      conversation: Conversation | null;
      event_count: number;
      status_history: unknown[];
      approvals: Approval[];
    }>(`/v1/executions/${id}`),
  executionEvents: (id: string, query: Record<string, QueryValue> = {}) =>
    apiFetch<{ execution_id: string } & Page<ExecutionEvent>>(`/v1/executions/${id}/events`, query),
  audit: (query: Record<string, QueryValue> = {}) =>
    apiFetch<Page<AuditEntry> & { authorization_events_available: boolean }>('/v1/audit', query),
  approvals: () => apiFetch<Page<Approval>>('/v1/approvals'),
  analytics: (days: number) => apiFetch<Analytics>('/v1/analytics', { days }),
  resources: () => apiFetch<ResourceInventory>('/v1/resources'),
  /** Web-chat write endpoints (Phase 7). Bearer token from localStorage
   *  when stored; never placed in a URL. */
  submitTask: (body: {
    prompt?: string;
    conversationId?: string;
    attachmentIds?: string[];
    nativeSessionRef?: string;
    model?: string;
    idempotencyKey?: string;
  }) =>
    apiWrite<{
      task?: Task;
      conversation_id: string | null;
      taskId?: string;
      nativeSessionId?: string;
    }>('/v1/tasks', body),
  nativeMemory: (query: Record<string, QueryValue> = {}) =>
    apiFetch<{ records: { id: string; text: string; revision: number; updatedAt: string }[] }>(
      '/v1/native-memory',
      query,
    ),
  nativeFileRoots: () =>
    apiFetch<{ roots: { name: string; handle: string; kind: string; sizeBytes: number | null }[] }>(
      '/v1/native-files/roots',
    ),
  nativeTerminals: () => apiFetch<{ active: string[] }>('/v1/native-terminals'),
  nativeResourceInventory: () =>
    apiFetch<{ resources: Record<string, unknown>[] }>('/v1/native-resources/inventory'),
  nativeModels: () =>
    apiFetch<{ models: { id: string; provider: string; available: boolean }[] }>(
      '/v1/native-resources/models',
    ),
  decideApproval: (id: string, decision: 'approved' | 'denied') =>
    apiWrite<{ ok: boolean; id: string; decision: string }>(`/v1/approvals/${id}/decide`, {
      decision,
    }),
  piProfile: () =>
    apiFetch<{ state: string; epoch: number; owner: string | null }>('/v1/pi-profile'),
  acquireProfile: (nonce: string) =>
    apiWrite<{ epoch: number }>('/v1/pi-profile/acquire', { owner: 'browser', nonce }),
  releaseProfile: () => apiWrite<{ ok: boolean }>('/v1/pi-profile/release', {}),
  runnerStatus: () => apiFetch<{ connected: boolean; synthetic: boolean }>('/v1/runner/status'),
  nativeSessions: () =>
    apiFetch<{ items: NativeSessionSummary[] }>('/v1/native-sessions', { limit: 50 }),
  continueTask: (id: string, prompt: string) =>
    apiWrite<{ task: Task; conversation_id: string }>(`/v1/tasks/${id}/continue`, { prompt }),
  cancelTask: (id: string) =>
    apiWrite<{ ok: boolean; task_id: string }>(`/v1/tasks/${id}/cancel`, {}),
  /** Phase 10: raw-byte upload; returns the stored attachment id. */
  uploadAttachment: async (file: File) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'x-filename': file.name,
      Accept: 'application/json',
      ...authHeaders(),
    };
    const response = await fetch('/v1/attachments', {
      method: 'POST',
      headers,
      body: file,
      credentials: 'include',
    });
    if (!response.ok) {
      let message = `upload failed (${response.status})`;
      try {
        const parsed = (await response.json()) as { error?: { message?: string } };
        if (parsed.error?.message) message = parsed.error.message;
      } catch {
        /* non-JSON error body */
      }
      throw new ApiError(response.status, 'upload_failed', message);
    }
    return (await response.json()) as {
      attachment: { id: string; filename: string; mimeType: string; sizeBytes: number };
    };
  },
};

export async function apiWrite<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...authHeaders(),
  };
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: 'include',
    });
  } catch (err) {
    throw new ApiError(
      0,
      'network_error',
      err instanceof Error ? err.message : 'network request failed',
    );
  }
  if (!response.ok) {
    let code = 'http_error';
    let message = `request failed (${response.status})`;
    try {
      const parsed = (await response.json()) as { error?: { code?: string; message?: string } };
      if (parsed.error?.code) code = parsed.error.code;
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, code, message);
  }
  return (await response.json()) as T;
}

/**
 * Contract for a future authenticated native /v2 client (phases 3–5).
 * Defined now so feature ports (01.1) have a stable target; no
 * implementation exists in this phase — components use the mock
 * ports in `web/src/features/`. Never points at upstream `/api/*`.
 */
export interface NativeClient {
  listProjects(): Promise<NativeProject[]>;
  listSessions(projectId?: string): Promise<NativeSession[]>;
  listMessages(sessionId: string): Promise<NativeMessage[]>;
  listModels(): Promise<NativeModel[]>;
  listResources(): Promise<NativeResource[]>;
  listTools(): Promise<NativeTool[]>;
}
