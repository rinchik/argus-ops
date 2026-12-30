import { readFileSync } from 'node:fs';
import { resolveSessionFile } from './session-discovery.js';

/**
 * Bounded native JSONL history projection (UI.2a). Reads one
 * worker-resolved session file and projects stable entry/parent
 * links plus message content; never returns raw profile bytes
 * beyond bounded, sanitized-by-shape message blocks. Malformed
 * lines are skipped, preserving the rest of the history.
 */
export const MAX_HISTORY_ENTRIES = 200;
export const MAX_HISTORY_CONTENT_CHARS = 20_000;

export interface HistoryEntry {
  readonly id: string;
  readonly parentId: string | null;
  readonly type: string;
  readonly timestamp?: string;
  role?: 'user' | 'assistant' | 'system' | 'tool';
  content?: Record<string, unknown>[];
  name?: string;
  provider?: string;
  modelId?: string;
  /** Assistant message model (Pi `model` / `responseModel`). */
  model?: string;
  level?: string;
  usage?: Record<string, number>;
  details?: string;
  /** Termination of an assistant message (stop/error/length/aborted). */
  stopReason?: string;
  errorMessage?: string;
  /** Message-level tool-result correlation (Pi `toolCallId`). */
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  resultDetails?: unknown;
}

export interface SessionHistory {
  readonly sessionId: string;
  readonly cwd?: string;
  readonly leafId: string | null;
  readonly entries: HistoryEntry[];
  readonly hasMore: boolean;
}

function projectContent(value: unknown): Record<string, unknown>[] | undefined {
  if (typeof value === 'string') {
    return value ? [{ type: 'text', text: value.slice(0, MAX_HISTORY_CONTENT_CHARS) }] : undefined;
  }
  if (!Array.isArray(value)) return undefined;
  const blocks: Record<string, unknown>[] = [];
  let used = 0;
  for (const block of value) {
    if (typeof block !== 'object' || block === null) continue;
    const copy: Record<string, unknown> = { ...(block as Record<string, unknown>) };
    for (const field of ['text', 'thinking'] as const) {
      if (typeof copy[field] === 'string' && used < MAX_HISTORY_CONTENT_CHARS) {
        const value = copy[field] as string;
        copy[field] = value.slice(0, MAX_HISTORY_CONTENT_CHARS - used);
        used += (copy[field] as string).length;
      }
    }
    blocks.push(copy);
    if (blocks.length >= 50) break;
  }
  return blocks.length > 0 ? blocks : undefined;
}

export function readSessionHistory(
  sessionDir: string,
  sessionId: string,
  options: { limit?: number; before?: string; leafId?: string } = {},
): SessionHistory | null {
  const file = resolveSessionFile(sessionDir, sessionId);
  if (!file) return null;
  const limit = Math.min(Math.max(options.limit ?? 100, 1), MAX_HISTORY_ENTRIES);
  const all: HistoryEntry[] = [];
  let cwd: string | undefined;
  try {
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed['type'] === 'session' && typeof parsed['cwd'] === 'string') {
        cwd = parsed['cwd'];
      }
      // The session header is metadata, not a history entry.
      if (parsed['type'] === 'session') continue;
      if (typeof parsed['id'] !== 'string') continue;
      const entry: HistoryEntry = {
        id: parsed['id'] as string,
        parentId: typeof parsed['parentId'] === 'string' ? parsed['parentId'] : null,
        type: typeof parsed['type'] === 'string' ? parsed['type'] : 'entry',
        ...(typeof parsed['timestamp'] === 'string' ? { timestamp: parsed['timestamp'] } : {}),
        ...(typeof parsed['name'] === 'string' ? { name: parsed['name'] } : {}),
      };
      if (entry.type === 'message' && typeof parsed['message'] === 'object' && parsed['message']) {
        const message = parsed['message'] as Record<string, unknown>;
        const rawRole = String(message['role'] ?? '');
        if (['user', 'assistant', 'system', 'tool', 'toolResult'].includes(rawRole)) {
          entry.role = (rawRole === 'toolResult' ? 'tool' : rawRole) as HistoryEntry['role'];
          const content = projectContent(message['content']);
          if (content) entry.content = content;
          if (typeof message['name'] === 'string') entry.name = message['name'];
          if (rawRole === 'assistant') {
            if (typeof message['provider'] === 'string') entry.provider = message['provider'];
            const model = message['model'] ?? message['responseModel'];
            if (typeof model === 'string') entry.model = model;
            if (typeof message['stopReason'] === 'string') entry.stopReason = message['stopReason'];
            if (typeof message['errorMessage'] === 'string')
              entry.errorMessage = message['errorMessage'];
          }
          if (rawRole === 'toolResult') {
            if (typeof message['toolCallId'] === 'string') entry.toolCallId = message['toolCallId'];
            const toolName = message['toolName'] ?? message['name'];
            if (typeof toolName === 'string') entry.toolName = toolName;
            if (typeof message['isError'] === 'boolean') entry.isError = message['isError'];
            if (message['details'] !== undefined) entry.resultDetails = message['details'];
          }
          if (message['usage'] && typeof message['usage'] === 'object') {
            const usage: Record<string, number> = {};
            for (const [key, value] of Object.entries(
              message['usage'] as Record<string, unknown>,
            )) {
              if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
            }
            if (Object.keys(usage).length > 0) entry.usage = usage;
          }
        }
      } else if (entry.type === 'model_change') {
        if (typeof parsed['provider'] === 'string') entry.provider = parsed['provider'];
        if (typeof parsed['modelId'] === 'string') entry.modelId = parsed['modelId'];
      } else if (entry.type === 'thinking_level_change') {
        // Pi 1.12 writes `thinkingLevel`; older records used `level`.
        const level = parsed['thinkingLevel'] ?? parsed['level'];
        if (typeof level === 'string') entry.level = level;
      } else if (entry.type === 'compaction') {
        const summary = parsed['summary'] ?? parsed['details'];
        if (typeof summary === 'string') entry.details = summary.slice(0, 4000);
      } else if (entry.type === 'branch_summary') {
        const summary = parsed['summary'] ?? parsed['details'];
        if (typeof summary === 'string') entry.details = summary.slice(0, 4000);
      } else if (entry.type === 'custom_message' || entry.type === 'custom') {
        const text = parsed['text'] ?? parsed['content'] ?? parsed['details'];
        if (typeof text === 'string') entry.details = text.slice(0, 4000);
        if (typeof parsed['name'] === 'string') entry.name = parsed['name'];
      } else if (entry.type === 'label') {
        if (typeof parsed['label'] === 'string') entry.details = parsed['label'].slice(0, 500);
        if (typeof parsed['targetId'] === 'string') entry.name = parsed['targetId'];
      } else if (entry.type === 'session_info') {
        if (typeof parsed['name'] === 'string') entry.name = parsed['name'];
      } else if (entry.type === 'usage') {
        if (parsed['usage'] && typeof parsed['usage'] === 'object') {
          const usage: Record<string, number> = {};
          for (const [key, value] of Object.entries(parsed['usage'] as Record<string, unknown>)) {
            if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
          }
          if (Object.keys(usage).length > 0) entry.usage = usage;
        }
      }
      all.push(entry);
    }
  } catch {
    return null;
  }
  const leafId = options.leafId ?? all.at(-1)?.id ?? null;
  let window = all;
  if (options.leafId) {
    // Branch view: only the ancestor path ending at leafId.
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const path: HistoryEntry[] = [];
    let cursor: string | null = options.leafId;
    while (cursor) {
      const entry = byId.get(cursor);
      if (!entry) break;
      path.unshift(entry);
      cursor = entry.parentId;
    }
    window = path;
  }
  if (options.before) {
    // Page within the selected window (ancestor path when a
    // leaf is given), not the raw file order, so older pages
    // stay on the same branch.
    const index = window.findIndex((entry) => entry.id === options.before);
    if (index >= 0) window = window.slice(0, index);
  }
  const hasMore = window.length > limit;
  return {
    sessionId,
    ...(cwd !== undefined ? { cwd } : {}),
    leafId,
    entries: window.slice(-limit),
    hasMore,
  };
}
