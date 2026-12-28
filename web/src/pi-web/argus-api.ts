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

export async function argusFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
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

interface NativeSessionRow {
  ref: string;
  title: string | null;
  projectScope: string | null;
  cwd: string | null;
  busy: boolean;
  messageCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export async function listNativeSessions(limit = 200): Promise<SessionInfo[]> {
  const data = await argusFetch<{ items: NativeSessionRow[] }>(
    `/v1/native-sessions?limit=${limit}&offset=0`,
  );
  return data.items.map((row) => ({
    path: row.ref,
    id: row.ref,
    cwd: row.cwd ?? row.projectScope ?? '',
    ...(row.title ? { name: row.title } : {}),
    created: row.createdAt,
    modified: row.updatedAt,
    messageCount: row.messageCount ?? 0,
    firstMessage: row.title ?? '',
  }));
}

export interface HistoryEntryDto {
  id: string;
  parentId: string | null;
  type: string;
  timestamp?: string;
  role?: 'user' | 'assistant' | 'system' | 'tool';
  content?: Record<string, unknown>[];
  name?: string;
}

export interface HistoryDto {
  sessionId: string;
  cwd: string | null;
  leafId: string | null;
  entries: HistoryEntryDto[];
  hasMore: boolean;
}

export async function fetchSessionHistory(
  ref: string,
  options: { limit?: number; before?: string } = {},
): Promise<HistoryDto> {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.before) params.set('before', options.before);
  const query = params.toString() ? `?${params.toString()}` : '';
  return argusFetch<HistoryDto>(`/v1/native-sessions/${encodeURIComponent(ref)}/history${query}`);
}

function projectBlock(block: Record<string, unknown>): AssistantContentBlock | null {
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
    return {
      role: 'user',
      content: blocks.length > 1 ? (blocks as never) : (textBlocks.join('') ?? ''),
      ...(Number.isFinite(timestamp) ? { timestamp } : {}),
    };
  }
  if (entry.role === 'assistant') {
    return {
      role: 'assistant',
      content: entry.content
        .map(projectBlock)
        .filter((b): b is AssistantContentBlock => b !== null),
      model: '',
      provider: 'local',
      ...(Number.isFinite(timestamp) ? { timestamp } : {}),
    };
  }
  if (entry.role === 'tool') {
    const first = entry.content[0];
    return {
      role: 'toolResult',
      toolCallId: String(first?.['toolCallId'] ?? first?.['id'] ?? entry.id),
      toolName: typeof first?.['toolName'] === 'string' ? first['toolName'] : undefined,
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
  for (const entry of history.entries) {
    if (entry.type === 'thinking_level_change') {
      const parsed = entry as HistoryEntryDto & { thinkingLevel?: string };
      if (typeof parsed.thinkingLevel === 'string') thinkingLevel = parsed.thinkingLevel;
    }
    if (entry.type === 'model_change') {
      const parsed = entry as HistoryEntryDto & { provider?: string; modelId?: string };
      if (typeof parsed.modelId === 'string') {
        model = { provider: parsed.provider ?? 'local', modelId: parsed.modelId };
      }
    }
    const message = entryToMessage(entry);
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
    if (message) {
      messages.push(message);
      entryIds.push(entry.id);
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
  options: { limit?: number; before?: string } = {},
): Promise<SessionDataDto> {
  const history = await fetchSessionHistory(ref, {
    limit: options.limit ?? 100,
    ...(options.before ? { before: options.before } : {}),
  });
  return historyToSessionData(ref, history);
}

export async function createNativeSession(): Promise<string> {
  const row = await argusFetch<{ ref: string }>('/v1/native-sessions', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return row.ref;
}

export interface NativeModelDto {
  id: string;
  provider: string;
  name?: string;
  available?: boolean;
}

export async function listNativeModels(): Promise<{
  models: NativeModelDto[];
  thinkingLevels: string[];
}> {
  const data = await argusFetch<{
    models: { id: string; provider: string; available?: boolean }[];
    thinkingLevels?: string[];
  }>('/v1/native-resources/models');
  return {
    models: data.models.map((m) => ({ ...m, name: m.id })),
    thinkingLevels: data.thinkingLevels ?? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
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
  thinking?: string;
  idempotencyKey?: string;
}): Promise<{ taskId: string; idempotent: boolean; nativeSessionId: string }> {
  return argusFetch('/v1/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function cancelNativeTask(taskId: string): Promise<void> {
  await argusFetch(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
}

export async function nativeOperation(input: Record<string, unknown>): Promise<unknown> {
  return argusFetch('/v1/native-resources/operations', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function forkNativeSession(ref: string): Promise<string> {
  const row = await argusFetch<{ ref: string }>(`/v1/native-sessions/${encodeURIComponent(ref)}/fork`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return row.ref;
}

export async function renameNativeSession(ref: string, title: string): Promise<void> {
  await argusFetch(`/v1/native-sessions/${encodeURIComponent(ref)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
}

export interface AgentStateDto {
  running: boolean;
  state?: {
    model?: { provider: string; id: string };
    thinkingLevel?: string;
    isStreaming?: boolean;
    isPromptRunning?: boolean;
    isBashRunning?: boolean;
    isCompacting?: boolean;
    autoCompactionEnabled?: boolean;
    queuedMessages?: { steering?: string[]; followUp?: string[] } | null;
  };
}

/** Session state from native history; the Argus worker owns liveness. */
export async function fetchAgentState(ref: string): Promise<AgentStateDto> {
  try {
    const data = await getSessionData(ref, { limit: 1 });
    return {
      running: false,
      state: {
        model: data.context.model
          ? { provider: data.context.model.provider, id: data.context.model.modelId }
          : undefined,
        thinkingLevel: data.context.thinkingLevel,
        isStreaming: false,
        isPromptRunning: false,
        isBashRunning: false,
        isCompacting: false,
        autoCompactionEnabled: true,
        queuedMessages: { steering: [], followUp: [] },
      },
    };
  } catch {
    return { running: false };
  }
}
