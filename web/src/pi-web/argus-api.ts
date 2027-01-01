// Argus transport adapter for the ported Pi Web UI (UI.1b/UI.2/UI.3).
// Donor session ids are Argus opaque native-session refs; every call
// goes through the existing /v1 API. No donor /api/*, raw paths,
// Pi RPC, or profile access from the browser.
import type {
  AgentMessage,
  AssistantContentBlock,
  SessionEntry,
  SessionInfo,
  SessionTreeNode,
} from './lib/types.js';

export class ArgusApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ArgusApiError';
  }
}

/** Authorization header for direct fetches that bypass
 *  argusFetch (terminal, attachments, worktrees). Empty when
 *  no token is stored — loopback no-login deployments are
 *  unaffected. */
export function storedAuthHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem('argus.apiToken');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function argusFetch<T>(path: string, init?: RequestInit): Promise<T> {
  // Only send a JSON content type when there is a body: Fastify
  // rejects a bodyless request declared as application/json
  // (FST_ERR_CTP_EMPTY_JSON_BODY) before the handler, which made
  // Stop return 500. Bodyless POSTs (e.g. task cancel) must go
  // out without the header.
  const headers: Record<string, string> = {
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  // Token deployments (ARGUS_API_TOKEN set, e.g. the owner's
  // LAN bind) require a bearer token on every /v1 call except
  // health. Loopback no-login deployments have no stored token
  // and send nothing — behavior is unchanged there.
  if (!('Authorization' in headers) && !('authorization' in headers)) {
    Object.assign(headers, storedAuthHeaders());
  }
  if (init?.body !== undefined && !('Content-Type' in headers) && !('content-type' in headers)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  } & T;
  if (!res.ok) {
    throw new ArgusApiError(
      body.error?.message ?? `HTTP ${res.status}`,
      res.status,
      body.error?.code,
    );
  }
  return body;
}

let versionsCache: { appVersion: string; piVersion: string | null } | null = null;

export async function fetchAppVersions(): Promise<{
  appVersion: string;
  piVersion: string | null;
}> {
  if (versionsCache) return versionsCache;
  try {
    const health = await argusFetch<{ appVersion?: string; piVersion?: string | null }>(
      '/v1/health',
    );
    versionsCache = {
      appVersion: health.appVersion ?? '0.1.0',
      piVersion: health.piVersion ?? null,
    };
  } catch {
    versionsCache = { appVersion: '0.1.0', piVersion: null };
  }
  return versionsCache;
}

interface NativeSessionRow {
  ref: string;
  status?: 'active' | 'unflushed' | 'missing' | 'archived';
  title: string | null;
  projectScope: string | null;
  cwd: string | null;
  busy: boolean;
  messageCount: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Every native session, walked in server-capped 200-row
 *  pages. A single request only ever returns the 200 most
 *  recent sessions, so older deep links and searches must
 *  page through the offsets instead of trusting one fetch. */
export async function listNativeSessions(): Promise<SessionInfo[]> {
  const all: SessionInfo[] = [];
  const pageSize = 200;
  for (let offset = 0; offset < pageSize * 50; offset += pageSize) {
    const data = await argusFetch<{ items: NativeSessionRow[] }>(
      `/v1/native-sessions?limit=${pageSize}&offset=${offset}`,
    );
    for (const row of data.items) {
      all.push({
        path: row.ref,
        id: row.ref,
        cwd: row.cwd ?? row.projectScope ?? '',
        ...(row.title ? { name: row.title } : {}),
        created: row.createdAt,
        modified: row.updatedAt,
        messageCount: row.messageCount ?? 0,
        firstMessage: row.title ?? '',
      });
    }
    if (data.items.length < pageSize) break;
  }
  return all;
}

/** Resolve one opaque ref directly, regardless of list pagination. */
export async function fetchNativeSession(ref: string): Promise<SessionInfo> {
  const row = await argusFetch<NativeSessionRow>(`/v1/native-sessions/${encodeURIComponent(ref)}`);
  return {
    path: row.ref,
    id: row.ref,
    cwd: row.cwd ?? row.projectScope ?? '',
    ...(row.title ? { name: row.title } : {}),
    created: row.createdAt,
    modified: row.updatedAt,
    messageCount: row.messageCount ?? 0,
    firstMessage: row.title ?? '',
  };
}

export interface HistoryEntryDto {
  id: string;
  parentId: string | null;
  type: string;
  timestamp?: string;
  role?: 'user' | 'assistant' | 'system' | 'tool';
  content?: Record<string, unknown>[];
  name?: string;
  provider?: string;
  model?: string;
  modelId?: string;
  level?: string;
  thinkingLevel?: string;
  stopReason?: string;
  errorMessage?: string;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  resultDetails?: unknown;
  usage?: Record<string, number>;
  /** Compaction / branch-summary payload (worker projection). */
  details?: string;
}

export interface HistoryDto {
  sessionId: string;
  cwd: string | null;
  leafId: string | null;
  entries: HistoryEntryDto[];
  /** Full navigation skeleton (id/parentId only) when the
   *  worker supplies it; `entries` may be ancestry-only. */
  treeEntries?: Array<{
    id: string;
    parentId: string | null;
    type: string;
    timestamp?: string;
    name?: string;
  }>;
  hasMore: boolean;
}

export async function fetchSessionHistory(
  ref: string,
  options: { limit?: number; before?: string; leafId?: string } = {},
): Promise<HistoryDto> {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.before) params.set('before', options.before);
  if (options.leafId) params.set('leafId', options.leafId);
  const query = params.toString() ? `?${params.toString()}` : '';
  return argusFetch<HistoryDto>(`/v1/native-sessions/${encodeURIComponent(ref)}/history${query}`);
}

/** Fetch every history entry by paging backwards from the
 *  newest page (200-entry server cap per request). The result
 *  preserves file order and the first page's leaf/cwd, so
 *  long sessions export completely instead of stopping at
 *  the first 200 entries. A missing, empty or repeated cursor
 *  or the page cap stops the walk and the result keeps
 *  `hasMore: true` — a partial walk is never presented as
 *  complete, so search/export can refuse to overclaim. */
export async function fetchFullSessionHistory(
  ref: string,
  options: { leafId?: string } = {},
): Promise<HistoryDto> {
  const first = await fetchSessionHistory(ref, { limit: 200, ...options });
  const entries: HistoryEntryDto[] = [...first.entries];
  const seenCursors = new Set<string>();
  let before = first.entries[0]?.id;
  let hasMore = first.hasMore;
  let pages = 1;
  while (hasMore && before && !seenCursors.has(before) && pages <= 100) {
    seenCursors.add(before);
    const page = await fetchSessionHistory(ref, { limit: 200, before, ...options });
    if (page.entries.length === 0) {
      // Empty page with hasMore set: the cursor cannot advance.
      return { ...first, entries, hasMore: true };
    }
    entries.unshift(...page.entries);
    hasMore = page.hasMore;
    const next = page.entries[0]?.id;
    if (!hasMore) break;
    if (!next || seenCursors.has(next)) {
      // Repeated or missing cursor while more pages claim to
      // exist: the walk would loop. Partial by construction.
      return { ...first, entries, hasMore: true };
    }
    before = next;
    pages += 1;
  }
  if (hasMore) {
    // Page cap or first page without a cursor while hasMore
    // is set: partial by construction.
    return { ...first, entries, hasMore: true };
  }
  return { ...first, entries, hasMore: false };
}

/** Credential-looking patterns scrubbed from export text.
 *  Native originals stay in the session file; the downloaded
 *  JSON is a shared artifact and must not carry secrets that
 *  happened to pass through tool output or prompts. */
const EXPORT_SECRET_PATTERNS: Array<[RegExp, string]> = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    '[redacted private key]',
  ],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1[redacted]'],
  [/\b(AKIA[0-9A-Z]{16})\b/g, '[redacted aws key]'],
  [
    /\b((?:password|passwd|secret|api[_-]?key|token|credential)["'\s:=]+)[^\s"'`,;]+/gi,
    '$1[redacted]',
  ],
  [/\b(sk-[A-Za-z0-9_-]{12,})\b/g, '[redacted key]'],
];

export function redactExportText(text: string): string {
  return EXPORT_SECRET_PATTERNS.reduce(
    (acc, [pattern, replacement]) => acc.replace(pattern, replacement),
    text,
  );
}

/** Strip private thinking blocks and credential-looking
 *  values for export. Native originals stay in the session
 *  file; the downloaded JSON is a shared artifact. */
export function sanitizeHistoryForExport(history: HistoryDto): HistoryDto {
  return {
    ...history,
    entries: history.entries.map((entry) =>
      entry.content
        ? {
            ...entry,
            content: entry.content
              .filter((block) => block['type'] !== 'thinking')
              .map((block) =>
                block['type'] === 'text' && typeof block['text'] === 'string'
                  ? { ...block, text: redactExportText(block['text']) }
                  : block,
              ),
          }
        : entry,
    ),
  };
}

function projectBlock(block: Record<string, unknown>): AssistantContentBlock | null {
  if (!block || typeof block !== 'object') return null;
  if (block['type'] === 'text' && typeof block['text'] === 'string') {
    return { type: 'text', text: block['text'] };
  }
  if (block['type'] === 'thinking' && typeof block['thinking'] === 'string') {
    return { type: 'thinking', thinking: block['thinking'] };
  }
  if (block['type'] === 'toolCall' || block['type'] === 'tool_call') {
    const input =
      typeof block['input'] === 'object' && block['input'] !== null
        ? (block['input'] as Record<string, unknown>)
        : typeof block['arguments'] === 'object' && block['arguments'] !== null
          ? (block['arguments'] as Record<string, unknown>)
          : typeof block['args'] === 'object' && block['args'] !== null
            ? (block['args'] as Record<string, unknown>)
            : {};
    return {
      type: 'toolCall',
      toolCallId: String(block['toolCallId'] ?? block['id'] ?? ''),
      toolName: String(block['toolName'] ?? block['name'] ?? 'tool'),
      input,
    };
  }
  if (block['type'] === 'image') {
    return {
      type: 'image',
      source: {
        type: 'base64',
        ...(typeof block['mimeType'] === 'string' ? { media_type: block['mimeType'] } : {}),
        ...(typeof block['data'] === 'string' ? { data: block['data'] } : {}),
      },
    };
  }
  return null;
}

function entryToMessage(entry: HistoryEntryDto): AgentMessage | null {
  if (!entry.content) return null;
  const timestamp = entry.timestamp ? Date.parse(entry.timestamp) : undefined;
  if (entry.role === 'user') {
    const textBlocks = entry.content
      .filter((b) => b['type'] === 'text' && typeof b['text'] === 'string')
      .map((b) => b['text'] as string);
    const blocks = entry.content
      .map(projectBlock)
      .filter((b): b is NonNullable<ReturnType<typeof projectBlock>> => b !== null)
      .filter((b) => b.type === 'text' || b.type === 'image');
    // A single image-only entry must survive as a block array;
    // collapsing to joined text drops the image entirely.
    const hasImage = blocks.some((b) => b.type === 'image');
    return {
      role: 'user',
      content: hasImage || blocks.length > 1 ? (blocks as never) : (textBlocks.join('') ?? ''),
      ...(Number.isFinite(timestamp) ? { timestamp } : {}),
    };
  }
  if (entry.role === 'assistant') {
    const usage = entry.usage
      ? {
          input: entry.usage['input'] ?? 0,
          output: entry.usage['output'] ?? 0,
          cacheRead: entry.usage['cacheRead'] ?? 0,
          cacheWrite: entry.usage['cacheWrite'] ?? 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        }
      : undefined;
    return {
      role: 'assistant',
      content: entry.content
        .map(projectBlock)
        .filter((b): b is AssistantContentBlock => b !== null),
      model: entry.model ?? entry.modelId ?? '',
      provider: entry.provider ?? 'local',
      ...(entry.stopReason ? { stopReason: entry.stopReason } : {}),
      ...(entry.errorMessage ? { errorMessage: entry.errorMessage } : {}),
      ...(usage ? { usage } : {}),
      ...(Number.isFinite(timestamp) ? { timestamp } : {}),
    };
  }
  if (entry.role === 'tool') {
    return {
      role: 'toolResult',
      // Message-level correlation from Pi; content blocks carry
      // no call id, and the entry id is not a call id.
      toolCallId: entry.toolCallId ?? '',
      toolName: entry.toolName ?? entry.name,
      ...(entry.isError !== undefined ? { isError: entry.isError } : {}),
      ...(entry.resultDetails !== undefined ? { details: entry.resultDetails } : {}),
      content: entry.content
        .map(projectBlock)
        .filter((b): b is never => b !== null && (b.type === 'text' || b.type === 'image')),
      ...(Number.isFinite(timestamp) ? { timestamp } : {}),
    };
  }
  return null;
}

export interface SessionDataDto {
  sessionId: string;
  filePath: string;
  totalActiveMs: number;
  tree: SessionTreeNode[];
  leafId: string | null;
  snapshotRevision: string | null;
  treeFormat: 'summary';
  context: {
    messages: AgentMessage[];
    entryIds: string[];
    oldestEntryId: string | null;
    hasMore: boolean;
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
}

export function historyToSessionData(ref: string, history: HistoryDto): SessionDataDto {
  const messages: AgentMessage[] = [];
  const entryIds: string[] = [];
  const nodes = new Map<string, SessionTreeNode>();
  const roots: SessionTreeNode[] = [];
  let thinkingLevel = 'off';
  let model: { provider: string; modelId: string } | null = null;
  const messagesById = new Map<string, AgentMessage>();
  for (const entry of history.entries) {
    if (entry.type === 'thinking_level_change') {
      const parsed = entry as HistoryEntryDto & { level?: string; thinkingLevel?: string };
      const level = parsed.level ?? parsed.thinkingLevel;
      if (typeof level === 'string') thinkingLevel = level;
    }
    if (entry.type === 'model_change') {
      const parsed = entry as HistoryEntryDto & { provider?: string; modelId?: string };
      if (typeof parsed.modelId === 'string') {
        model = { provider: parsed.provider ?? 'local', modelId: parsed.modelId };
      }
    }
    const message = entryToMessage(entry);
    if (message) {
      messages.push(message);
      entryIds.push(entry.id);
      messagesById.set(entry.id, message);
    }
  }
  // Navigation tree: prefer the full treeEntries skeleton so
  // sibling branches remain visible when `entries` is only the
  // selected ancestry. Fall back to entries for older payloads.
  const treeSource = history.treeEntries?.length ? history.treeEntries : history.entries;
  for (const entry of treeSource) {
    const message = messagesById.get(entry.id);
    const sessionEntry = {
      type: entry.type,
      id: entry.id,
      parentId: entry.parentId,
      timestamp: entry.timestamp ?? '',
      ...(message ? { message } : {}),
    } as unknown as SessionEntry;
    const node: SessionTreeNode = { entry: sessionEntry, children: [] };
    nodes.set(entry.id, node);
    if (entry.parentId && nodes.has(entry.parentId)) {
      nodes.get(entry.parentId)?.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return {
    sessionId: ref,
    filePath: ref,
    totalActiveMs: 0,
    tree: roots,
    leafId: history.leafId,
    snapshotRevision: history.leafId ? `${history.leafId}:${history.entries.length}` : null,
    treeFormat: 'summary',
    context: {
      messages,
      entryIds,
      oldestEntryId: entryIds[0] ?? null,
      hasMore: history.hasMore,
      thinkingLevel,
      model,
    },
  };
}

export async function getSessionData(
  ref: string,
  options: { limit?: number; before?: string; leafId?: string } = {},
): Promise<SessionDataDto> {
  const history = await fetchSessionHistory(ref, {
    limit: options.limit ?? 100,
    ...(options.before ? { before: options.before } : {}),
    ...(options.leafId ? { leafId: options.leafId } : {}),
  });
  return historyToSessionData(ref, history);
}

export async function createNativeSession(projectScope?: string): Promise<string> {
  const row = await argusFetch<{ ref: string }>('/v1/native-sessions', {
    method: 'POST',
    body: JSON.stringify(projectScope ? { projectScope } : {}),
  });
  return row.ref;
}

export interface NativeModelDto {
  id: string;
  provider: string;
  name?: string;
  baseUrl?: string;
  api?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  input?: readonly string[];
  thinkingLevels?: readonly string[];
  thinkingLevelMap?: Record<string, string | null>;
  available?: boolean;
}

export interface NativeModelCatalogResponse {
  models: NativeModelDto[];
  thinkingLevels: string[];
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: string;
  enabledModels?: string[];
  packages?: string[];
}

export async function listNativeInventory(): Promise<Record<string, unknown>[]> {
  const data = await argusFetch<{ resources?: Record<string, unknown>[] }>(
    '/v1/native-resources/inventory',
  );
  return data.resources ?? [];
}

export async function listNativeSkills(): Promise<
  { name: string; description: string; disableModelInvocation: boolean }[]
> {
  const data = await argusFetch<{
    skills?: Array<{ name: string; description: string; disableModelInvocation?: boolean }>;
  }>('/v1/native-resources/skills');
  return (data.skills ?? []).map((skill) => ({
    ...skill,
    disableModelInvocation: skill.disableModelInvocation ?? false,
  }));
}

export interface PendingApproval {
  id: string;
  task_id: string | null;
  action: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  details: string | null;
  requested_at: string;
  expires_at: string | null;
  run_id: string | null;
  /** Session the approval is bound to, when the server
   *  resolved one from trusted run/task state. */
  session_id?: string | null;
}

export async function listPendingApprovals(sessionId?: string | null): Promise<PendingApproval[]> {
  const query = sessionId
    ? `/v1/approvals?status=pending&session=${encodeURIComponent(sessionId)}`
    : '/v1/approvals?status=pending';
  const data = await argusFetch<{ items?: PendingApproval[] }>(query);
  return (data.items ?? []).filter(
    (a) =>
      a.status === 'pending' && (!a.expires_at || new Date(a.expires_at).getTime() > Date.now()),
  );
}

export async function decideApproval(id: string, decision: 'approved' | 'denied'): Promise<void> {
  await argusFetch(`/v1/approvals/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision, decidedBy: 'owner' }),
  });
}

export async function listNativeModels(): Promise<NativeModelCatalogResponse> {
  const data = await argusFetch<{
    models: NativeModelDto[];
    thinkingLevels?: string[];
    defaultProvider?: string;
    defaultModel?: string;
    defaultThinkingLevel?: string;
    enabledModels?: string[];
    packages?: string[];
  }>('/v1/native-resources/models');
  return {
    models: data.models.map((m) => ({ ...m, name: m.name ?? m.id })),
    thinkingLevels: data.thinkingLevels ?? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    ...(data.defaultProvider ? { defaultProvider: data.defaultProvider } : {}),
    ...(data.defaultModel ? { defaultModel: data.defaultModel } : {}),
    ...(data.defaultThinkingLevel ? { defaultThinkingLevel: data.defaultThinkingLevel } : {}),
    ...(data.enabledModels ? { enabledModels: data.enabledModels } : {}),
    ...(data.packages ? { packages: data.packages } : {}),
  };
}

export async function activeRunForSession(ref: string): Promise<string | null> {
  try {
    const data = await argusFetch<{ runId: string | null }>(
      `/v1/native-sessions/${encodeURIComponent(ref)}/active-run`,
    );
    return data.runId;
  } catch {
    return null;
  }
}

export async function submitNativeTask(input: {
  nativeSessionRef: string;
  prompt: string;
  model?: string;
  provider?: string;
  thinking?: string;
  idempotencyKey?: string;
  attachmentIds?: string[];
}): Promise<{ taskId: string; idempotent: boolean; nativeSessionId: string }> {
  return argusFetch('/v1/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function cancelNativeTask(taskId: string): Promise<void> {
  await argusFetch(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
}

export async function forkNativeSession(
  ref: string,
  options: { entryId?: string; includeEntry?: boolean; clone?: boolean } = {},
): Promise<string> {
  const row = await argusFetch<{ ref: string }>(
    `/v1/native-sessions/${encodeURIComponent(ref)}/fork`,
    {
      method: 'POST',
      body: JSON.stringify(options),
    },
  );
  return row.ref;
}

/** Named Pi session command executed in the worker. */
export async function sessionCommand<T = unknown>(
  ref: string,
  command: Record<string, unknown>,
): Promise<T> {
  const row = await argusFetch<{ result?: T }>(
    `/v1/native-sessions/${encodeURIComponent(ref)}/command`,
    {
      method: 'POST',
      body: JSON.stringify({ command }),
    },
  );
  return row.result as T;
}

export async function renameNativeSession(ref: string, title: string): Promise<void> {
  await argusFetch(`/v1/native-sessions/${encodeURIComponent(ref)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
}

/** One-click title generation. The backend selects the most
 *  efficient available local model automatically; an explicit
 *  model is only sent for a deliberate override. */
export async function generateNativeTitle(
  ref: string,
  options: { model?: string; baseTitle?: string | null } = {},
): Promise<{ title: string; model: string; skipped?: boolean }> {
  return argusFetch(`/v1/native-sessions/${encodeURIComponent(ref)}/generate-title`, {
    method: 'POST',
    body: JSON.stringify({
      ...(options.model ? { model: options.model } : {}),
      ...(options.baseTitle !== undefined ? { baseTitle: options.baseTitle } : {}),
    }),
  });
}

export async function setTitleModel(model: string): Promise<void> {
  await argusFetch('/v1/native-sessions/title-model', {
    method: 'POST',
    body: JSON.stringify({ model }),
  });
}

export interface ActiveTaskDto {
  busy: boolean;
  queued?: Array<{ id: string; status: string; prompt: string }>;
  task: {
    id: string;
    status?: string;
    model?: string | null;
    provider?: string | null;
    thinkingLevel?: string | null;
  } | null;
}

export async function fetchActiveTask(ref: string): Promise<ActiveTaskDto> {
  return argusFetch<ActiveTaskDto>(`/v1/native-sessions/${encodeURIComponent(ref)}/active-task`);
}

export interface AgentStateDto {
  running: boolean;
  taskId?: string;
  state?: {
    model?: { provider: string; id: string };
    thinkingLevel?: string;
    isStreaming?: boolean;
    isPromptRunning?: boolean;
    isBashRunning?: boolean;
    isCompacting?: boolean;
    autoCompactionEnabled?: boolean;
    contextUsage?: {
      percent: number | null;
      contextWindow: number;
      tokens: number | null;
    } | null;
    queuedMessages?: { steering?: string[]; followUp?: string[] } | null;
  };
}

/** Session state: busy comes from actual queued/running tasks.
 *  Live model/thinking/compaction/context usage come from the
 *  worker (Pi `get_state` + `get_session_stats`), so ordinary
 *  polls do not re-parse and re-download full history. History
 *  is only the fallback when the worker state read fails.
 *  A failed busy read throws so reconciliation leaves the
 *  outcome unresolved instead of reporting idle. */
export async function fetchAgentState(ref: string): Promise<AgentStateDto> {
  const active = await argusFetch<{
    busy: boolean;
    queued?: Array<{ id: string; status: string; prompt: string }>;
    task: {
      id?: string;
      model?: string | null;
      provider?: string | null;
      thinkingLevel?: string | null;
    } | null;
  }>(`/v1/native-sessions/${encodeURIComponent(ref)}/active-task`);
  let model: { provider: string; id: string } | undefined;
  let thinkingLevel: string | undefined;
  let isCompacting: boolean | undefined;
  let autoCompactionEnabled: boolean | undefined;
  let contextUsage:
    { percent: number | null; contextWindow: number; tokens: number | null } | null | undefined;
  try {
    const live = await sessionCommand<{
      model?: { provider: string; id: string };
      thinkingLevel?: string;
      isCompacting?: boolean;
      autoCompactionEnabled?: boolean;
    }>(ref, { type: 'get_state' });
    if (live.model?.provider && live.model?.id) {
      model = { provider: live.model.provider, id: live.model.id };
    }
    if (typeof live.thinkingLevel === 'string') thinkingLevel = live.thinkingLevel;
    if (typeof live.isCompacting === 'boolean') isCompacting = live.isCompacting;
    if (typeof live.autoCompactionEnabled === 'boolean') {
      autoCompactionEnabled = live.autoCompactionEnabled;
    }
    try {
      const stats = await sessionCommand<{
        contextUsage?: {
          percent: number | null;
          contextWindow: number;
          tokens: number | null;
        } | null;
      }>(ref, { type: 'get_session_stats' });
      // Inactive sessions answer passively from the session file
      // and omit contextUsage entirely: unknown is not null, and
      // must not overwrite the active session's live usage.
      if (Object.prototype.hasOwnProperty.call(stats, 'contextUsage')) {
        contextUsage = stats.contextUsage ?? null;
      }
    } catch {
      // Context usage is telemetry; its absence is reported
      // as unavailable rather than failing the state read.
      contextUsage = undefined;
    }
  } catch {
    // Worker state may be pending/unavailable while a turn is
    // queued; busy state above remains authoritative.
    try {
      const data = await getSessionData(ref);
      if (data.context.model) {
        model = { provider: data.context.model.provider, id: data.context.model.modelId };
      }
      thinkingLevel = data.context.thinkingLevel;
    } catch {
      if (active.task?.model && active.task.provider) {
        model = { provider: active.task.provider, id: active.task.model };
      }
      thinkingLevel = active.task?.thinkingLevel ?? undefined;
    }
  }
  return {
    running: active.busy,
    ...(active.task?.id ? { taskId: active.task.id } : {}),
    state: {
      ...(model ? { model } : {}),
      ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
      isStreaming: active.busy,
      isPromptRunning: active.busy,
      isBashRunning: false,
      ...(isCompacting !== undefined ? { isCompacting } : {}),
      ...(autoCompactionEnabled !== undefined ? { autoCompactionEnabled } : {}),
      ...(contextUsage !== undefined ? { contextUsage } : {}),
      // Durable queued Argus turns are live state. Pi in-process
      // steer/follow-up queues have no read-only RPC, so steering
      // stays empty rather than invented; queued turns are
      // reported as follow-ups.
      queuedMessages: {
        steering: [],
        followUp: (active.queued ?? [])
          .filter((q) => q.id !== active.task?.id)
          .map((q) => q.prompt),
      },
    },
  };
}

// ---------- native file handles ----------

export interface FileHandle {
  name: string;
  /** Canonical display path for allowed roots. */
  path?: string;
  handle: string;
  kind: 'file' | 'dir' | 'directory';
  sizeBytes?: number | null;
}

export async function nativeFileRoots(): Promise<FileHandle[]> {
  const data = await argusFetch<{ roots: FileHandle[] }>('/v1/native-files/roots');
  return (data.roots ?? []).map((root) => ({ ...root, kind: 'dir' as const }));
}

export async function listFileHandles(handle: string): Promise<FileHandle[]> {
  const data = await argusFetch<{ entries: FileHandle[] }>(
    `/v1/native-files/${encodeURIComponent(handle)}`,
  );
  return (data.entries ?? []).map((entry) => ({
    ...entry,
    kind: entry.kind === 'directory' ? ('dir' as const) : entry.kind,
  }));
}

export async function fetchFileContent(
  handle: string,
): Promise<{ text: string; sizeBytes: number }> {
  const data = await argusFetch<{ content: string; sizeBytes: number }>(
    `/v1/native-files/${encodeURIComponent(handle)}/read`,
  );
  return { text: data.content, sizeBytes: data.sizeBytes };
}

/** Longest-prefix root match: canonical display path first
 *  (e.g. /Volumes/Projects/workspace), then the root name.
 *  Same-name roots are disambiguated by the full path. */
function matchRoot(roots: FileHandle[], path: string): { root: FileHandle; rest: string[] } | null {
  const normalized = path.replace(/\/+$/, '');
  let best: { root: FileHandle; rest: string[]; len: number } | null = null;
  for (const root of roots) {
    for (const prefix of [root.path, root.name].filter((p): p is string => !!p)) {
      const clean = prefix.replace(/\/+$/, '');
      if (normalized === clean) {
        if (!best || clean.length > best.len) best = { root, rest: [], len: clean.length };
      } else if (normalized.startsWith(clean + '/')) {
        if (!best || clean.length > best.len)
          best = {
            root,
            rest: normalized
              .slice(clean.length + 1)
              .split('/')
              .filter(Boolean),
            len: clean.length,
          };
      }
    }
  }
  return best;
}

/** Resolve a project/display path to a file handle. */
export async function resolveNativeHandle(path: string): Promise<FileHandle | null> {
  if (!path) return null;
  const roots = await nativeFileRoots();
  const matched = matchRoot(roots, path);
  if (!matched) return null;
  let handle: FileHandle = matched.root;
  for (const segment of matched.rest) {
    const children = await listFileHandles(handle.handle);
    const next = children.find((child) => child.name === segment);
    if (!next) return null;
    handle = next;
  }
  return handle;
}

/** Byte-exact download of a native file handle (P.3d).
 *  Fetches raw bytes, not a text round-trip, and triggers a
 *  browser save as `fileName`. */
export async function downloadNativeFile(handle: string, fileName: string): Promise<void> {
  const response = await fetch(`/v1/native-files/${encodeURIComponent(handle)}/download`);
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(detail?.error?.message ?? `download failed (${response.status})`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Create a new file under a directory handle from the raw
 *  bytes of a File (P.3d). Resolves with the new handle;
 *  rejects with a 409-style error when the name exists and
 *  overwrite is not set. */
export async function uploadNativeFile(
  parentHandle: string,
  file: File,
  opts: { overwrite?: boolean } = {},
): Promise<{ handle: string; name: string }> {
  const buffer = await file.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const data = btoa(binary);
  try {
    return await argusFetch<{ handle: string; name: string }>(
      `/v1/native-files/${encodeURIComponent(parentHandle)}/upload`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: file.name,
          data,
          ...(opts.overwrite ? { overwrite: true } : {}),
        }),
      },
    );
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'upload failed';
    if (/already exists/i.test(message)) {
      throw new Error(`file_exists: ${file.name} already exists`);
    }
    throw cause;
  }
}

/** Fetch raw file bytes through the byte-exact download
 *  endpoint (P.3d) for previews that must not go through
 *  the text read path. */
export async function fetchFileBytes(handle: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const response = await fetch(`/v1/native-files/${encodeURIComponent(handle)}/download`);
  if (!response.ok) throw new Error(`file read failed (${response.status})`);
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    mime: response.headers.get('content-type') ?? 'application/octet-stream',
  };
}

export async function writeNativeFile(path: string, content: string): Promise<void> {
  const handle = await resolveNativeHandle(path);
  if (!handle) throw new Error('file not found');
  await argusFetch(`/v1/native-files/${encodeURIComponent(handle.handle)}/write`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
}

export async function nativeGitStatus(repo: string): Promise<{ status: string }> {
  return argusFetch<{ status: string }>(`/v1/native-git/status?repo=${encodeURIComponent(repo)}`);
}

export async function nativeGitDiff(repo: string): Promise<{ diff: string }> {
  return argusFetch<{ diff: string }>(`/v1/native-git/diff?repo=${encodeURIComponent(repo)}`);
}

export async function fetchSessionEntryThinking(
  ref: string,
  entryId: string,
  blockIndex?: number,
): Promise<string> {
  // Page backwards until the entry is found; the first page is
  // only the newest 200 entries.
  let before: string | undefined;
  for (;;) {
    const { entries, hasMore } = await fetchSessionHistory(ref, {
      limit: 200,
      ...(before ? { before } : {}),
    });
    const entry = entries.find((item) => item.id === entryId);
    if (entry) {
      if (typeof blockIndex === 'number') {
        const block = entry.content?.[blockIndex];
        if (block?.['type'] === 'thinking' && typeof block['thinking'] === 'string') {
          return block['thinking'] as string;
        }
        throw new Error('thinking block not found for entry');
      }
      const thinking = entry.content?.find(
        (block) => block['type'] === 'thinking' && typeof block['thinking'] === 'string',
      );
      if (typeof thinking?.['thinking'] === 'string') return thinking['thinking'] as string;
      throw new Error('thinking block not found for entry');
    }
    if (!hasMore || entries.length === 0) break;
    before = entries[0]?.id;
  }
  throw new Error('entry not found');
}

/** Server-side bounded search over all worker-visible
 *  native sessions (P.4e). The previous client scan only
 *  looked at 20 sessions and one history page each. */
export async function searchNativeSessions(q: string): Promise<{
  results: Array<{
    session: SessionInfo;
    entryId?: string;
    blockIndex: number;
    before: string;
    match: string;
    after: string;
  }>;
  truncated: boolean;
}> {
  const needle = q.toLowerCase();
  const [data, sessions] = await Promise.all([
    argusFetch<{
      results: Array<{
        ref: string;
        sessionId: string;
        entryId: string;
        role: string;
        snippet: string;
      }>;
    }>(`/v1/native-sessions/search?q=${encodeURIComponent(q)}`),
    listNativeSessions(),
  ]);
  const byRef = new Map(sessions.map((session) => [session.id, session]));
  const results: Awaited<ReturnType<typeof searchNativeSessions>>['results'] = [];
  for (const hit of data.results) {
    const session = byRef.get(hit.ref);
    if (!session) continue;
    const idx = hit.snippet.toLowerCase().indexOf(needle);
    results.push({
      session,
      entryId: hit.entryId,
      blockIndex: 0,
      before: idx > 0 ? hit.snippet.slice(0, idx) : '',
      match: idx >= 0 ? hit.snippet.slice(idx, idx + q.length) : hit.snippet,
      after: idx >= 0 ? hit.snippet.slice(idx + q.length) : '',
    });
  }
  return { results, truncated: data.results.length >= 50 };
}

export async function browseNativeDirectories(path?: string): Promise<{
  path?: string;
  parentPath?: string | null;
  directories?: { name: string; path: string }[];
}> {
  const roots = await nativeFileRoots();
  if (!path) {
    return {
      directories: roots.map((root) => ({ name: root.name, path: root.path ?? root.name })),
    };
  }
  const matched = matchRoot(roots, path);
  if (!matched) return { directories: [] };
  let handle: FileHandle = matched.root;
  for (const segment of matched.rest) {
    const children = await listFileHandles(handle.handle);
    const next = children.find(
      (child) => child.name === segment && (child.kind === 'dir' || child.kind === 'directory'),
    );
    if (!next) return { directories: [] };
    handle = next;
  }
  const children = await listFileHandles(handle.handle);
  const displayBase = matched.root.path ?? matched.root.name;
  const currentDisplay =
    matched.rest.length > 0 ? `${displayBase}/${matched.rest.join('/')}` : displayBase;
  return {
    path: currentDisplay,
    parentPath:
      matched.rest.length > 1 ? `${displayBase}/${matched.rest.slice(0, -1).join('/')}` : null,
    directories: children
      .filter((child) => child.kind === 'dir' || child.kind === 'directory')
      .map((child) => ({ name: child.name, path: `${currentDisplay}/${child.name}` })),
  };
}

export async function readLocalFileDataUrl(filePath: string): Promise<string | null> {
  const file = await resolveNativeHandle(filePath);
  if (!file || file.kind === 'dir' || file.kind === 'directory') return null;
  const { bytes, mime } = await fetchFileBytes(file.handle);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

const fileIndexCache = new Map<
  string,
  { files: string[]; truncated: boolean; fetchedAt: number }
>();

export async function fetchFileIndex(
  cwd: string,
): Promise<{ files: string[]; truncated: boolean }> {
  const cached = fileIndexCache.get(cwd);
  if (cached && Date.now() - cached.fetchedAt < 10_000)
    return { files: cached.files, truncated: cached.truncated };
  const files: string[] = [];
  let truncated = false;
  const visit = async (handle: FileHandle, prefix: string, depth: number): Promise<void> => {
    if (truncated || depth > 3 || files.length > 3000) {
      truncated = true;
      return;
    }
    let children: FileHandle[] = [];
    try {
      children = await listFileHandles(handle.handle);
    } catch {
      return;
    }
    for (const child of children) {
      if (files.length > 3000) {
        truncated = true;
        return;
      }
      const rel = prefix ? `${prefix}/${child.name}` : child.name;
      if (child.kind === 'file') files.push(rel);
      else if (
        (child.kind === 'dir' || child.kind === 'directory') &&
        child.name !== 'node_modules' &&
        !child.name.startsWith('.')
      ) {
        await visit(child, rel, depth + 1);
      }
    }
  };
  const roots = await nativeFileRoots();
  // Scope the index to the root containing cwd when known;
  // results are display-path-prefixed so resolveNativeHandle
  // can open them. Falls back to all roots for unknown cwds.
  const matched = matchRoot(roots, cwd);
  const scoped: { root: FileHandle; rest: string[] }[] = matched
    ? [matched]
    : roots.map((root) => ({ root, rest: [] as string[] }));
  for (const { root, rest } of scoped) {
    let start: FileHandle = root;
    let ok = true;
    for (const segment of rest) {
      const children = await listFileHandles(start.handle);
      const next = children.find((c) => c.name === segment);
      if (!next) {
        ok = false;
        break;
      }
      start = next;
    }
    if (!ok) continue;
    const prefix = [root.path ?? root.name, ...rest].join('/');
    await visit(start, prefix, 0);
    if (truncated) break;
  }
  fileIndexCache.set(cwd, { files, truncated, fetchedAt: Date.now() });
  return { files, truncated };
}

export async function searchFileIndex(
  cwd: string,
  q: string,
): Promise<{ matches: { path: string; name: string; dir: string; isDir: boolean }[] }> {
  const { files } = await fetchFileIndex(cwd);
  const needle = q.toLowerCase();
  const matches = files
    .filter((path) => path.toLowerCase().includes(needle))
    .slice(0, 50)
    .map((path) => {
      const parts = path.split('/');
      return {
        path,
        name: parts[parts.length - 1] ?? path,
        dir: parts.slice(0, -1).join('/'),
        isDir: false,
      };
    });
  return { matches };
}
