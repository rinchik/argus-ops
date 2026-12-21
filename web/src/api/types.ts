export type TaskStatus =
  'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type ExecutionStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

export interface Task {
  id: string;
  conversation_id: string;
  source: string;
  status: TaskStatus;
  prompt: string;
  result: string | null;
  error: string | null;
  pi_session_id: string | null;
  model: string | null;
  follow_up_count: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
}

export interface Execution {
  id: string;
  task_id: string;
  pi_session_id: string | null;
  model: string | null;
  status: ExecutionStatus;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  error: string | null;
  conversation_id?: string;
  prompt?: string;
  source?: string;
}

export interface ExecutionEvent {
  id: number;
  execution_id: string;
  seq: number;
  event_type: string;
  /** API returns the stored JSON string; newer endpoints may parse it. */
  payload: string | Record<string, unknown>;
  created_at: string;
}

export interface Conversation {
  id: string;
  source: string;
  channel_id: string;
  guild_id: string | null;
  title: string | null;
  created_at: string;
  last_activity_at: string;
  task_count?: number;
  message_count?: number;
}

export type MessageDirection = 'inbound' | 'outbound';
export type MessageKind =
  'task' | 'command' | 'ack' | 'result' | 'error' | 'progress' | 'denied' | 'system';

export interface Attachment {
  id: string;
  message_id: number;
  task_id: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  source: string;
  created_at: string;
}

export interface Message {
  id: number;
  conversation_id: string;
  task_id: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
  direction: MessageDirection | null;
  kind: MessageKind | null;
  sender_id: string | null;
  sender_display_name: string | null;
  external_message_id: string | null;
  sent_at: string | null;
  attachments?: Attachment[];
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface Overview {
  uptime_seconds: number;
  checks: { database: string; pi: string; discord: string };
  ollama: { available: boolean; baseUrl: string | null; models: string[]; error: string | null };
  pi: { running: boolean; provider: string | null; model: string | null; tools: string[] };
  tasks_by_status: Record<string, number>;
  executions_by_status: Record<string, number>;
  active_tasks: Task[];
  total_tasks: number;
  total_executions: number;
  total_conversations: number;
  total_messages: number;
  tokens: {
    input: number | null;
    output: number | null;
    cache_read: number | null;
    cache_write: number | null;
    executions_with_usage: number;
  };
  avg_duration_ms: number | null;
  recent_tasks: Task[];
  recent_messages: Message[];
}

export interface Analytics {
  days: number;
  daily: {
    date: string;
    executions: number;
    completed: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    avgDurationMs: number | null;
  }[];
  byStatus: Record<string, number>;
  byModel: {
    model: string;
    executions: number;
    inputTokens: number;
    outputTokens: number;
    avgDurationMs: number | null;
  }[];
  toolUsage: {
    tool: string;
    starts: number;
    ends: number;
    errors: number;
    avgDurationMs: number | null;
  }[];
  duration: { count: number; avgMs: number | null; p95Ms: number | null; maxMs: number | null };
  successRate: number | null;
  unavailable: string[];
}

export interface AuditEntry {
  kind: string;
  origin: 'tool' | 'model' | 'system' | 'user';
  event_type: string;
  at: string;
  task_id: string | null;
  execution_id: string | null;
  conversation_id: string | null;
  model: string | null;
  status: string | null;
  payload: unknown;
}

export interface Approval {
  id: string;
  task_id: string | null;
  action: string;
  status: 'pending' | 'approved' | 'denied';
  details: string | null;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export interface ResourceItem {
  kind: 'skill' | 'extension' | 'prompt-template';
  name: string;
  path: string;
  source: string;
  description: string | null;
  valid: boolean;
  issues: string[];
  sizeBytes: number | null;
  modifiedAt: string | null;
  disableModelInvocation?: boolean;
  argumentHint?: string | null;
}

export interface PackageInfo {
  name: string;
  version: string | null;
  description: string | null;
  source: string;
  path: string | null;
  extensions: string[];
  skills: string[];
  prompts: string[];
  themes: string[];
  dependencies: Record<string, string>;
  valid: boolean;
  issues: string[];
  resolution: 'declared' | 'installed';
}

export interface ResourceInventory {
  scannedAt: string;
  agentDir: string;
  pi: {
    tools: string[];
    provider: string | null;
    model: string | null;
    noExtensions: boolean;
    noSkills: boolean;
    noPromptTemplates: boolean;
  };
  configured: Record<string, string[]>;
  skills: ResourceItem[];
  extensions: ResourceItem[];
  promptTemplates: ResourceItem[];
  packages: PackageInfo[];
  settings: {
    available: boolean;
    defaultProvider: string | null;
    defaultModel: string | null;
    packages: PackageInfo[];
    resourceLists: { extensions: string[]; skills: string[]; prompts: string[] };
    issues: string[];
  };
  live: {
    available: boolean;
    error: string | null;
    commands: unknown[];
    models: unknown[];
    state: unknown;
  } | null;
  missingDirs: string[];
  diagnostics: string[];
  counts: {
    skills: number;
    extensions: number;
    promptTemplates: number;
    packages: number;
    invalid: number;
  };
}

export type QueryValue = string | number | boolean | undefined | null;

export function parsePayload(payload: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof payload !== 'string') return payload;
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { raw: payload };
  }
}
