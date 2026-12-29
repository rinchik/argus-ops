import { readFileSync } from 'node:fs';
import { walkSessionFiles } from './session-discovery.js';

/** Bounded native history search (P.4e). Scans the .jsonl
 *  files under the session dir (header-verified by the
 *  caller-visible id) for a case-insensitive substring in
 *  user/assistant text blocks. Never returns raw profile
 *  bytes beyond a short snippet around the match. */

export const MAX_SEARCH_MATCHES = 50;
export const MAX_SEARCH_FILES = 500;

export interface HistorySearchMatch {
  readonly sessionId: string;
  readonly entryId: string;
  readonly role: 'user' | 'assistant';
  readonly snippet: string;
  readonly timestamp?: string;
}

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (block): block is { type: string; text?: string } =>
        typeof block === 'object' &&
        block !== null &&
        (block as { type?: unknown }).type === 'text' &&
        typeof (block as { text?: unknown }).text === 'string',
    )
    .map((block) => block.text ?? '')
    .join(' ');
}

export function searchSessionHistory(
  sessionDir: string,
  query: string,
  options: { maxMatches?: number } = {},
): HistorySearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  const maxMatches = Math.min(
    Math.max(options.maxMatches ?? MAX_SEARCH_MATCHES, 1),
    MAX_SEARCH_MATCHES,
  );
  const matches: HistorySearchMatch[] = [];
  let files = 0;
  for (const file of walkSessionFiles(sessionDir)) {
    if (files >= MAX_SEARCH_FILES || matches.length >= maxMatches) break;
    files += 1;
    let sessionId: string | null = null;
    let lines: string[];
    try {
      lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    } catch {
      continue;
    }
    for (const line of lines) {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed['type'] === 'session' && typeof parsed['id'] === 'string') {
        sessionId = parsed['id'];
        continue;
      }
      if (!sessionId || parsed['type'] !== 'message' || typeof parsed['id'] !== 'string') continue;
      const message = parsed['message'] as Record<string, unknown> | undefined;
      if (!message || (message['role'] !== 'user' && message['role'] !== 'assistant')) continue;
      const text = blockText(message['content']);
      const index = text.toLowerCase().indexOf(needle);
      if (index < 0) continue;
      const start = Math.max(0, index - 40);
      const snippet = text
        .slice(start, index + needle.length + 60)
        .replace(/\s+/g, ' ')
        .trim();
      matches.push({
        sessionId,
        entryId: parsed['id'],
        role: message['role'],
        snippet: snippet.slice(0, 200),
        ...(typeof parsed['timestamp'] === 'string' ? { timestamp: parsed['timestamp'] } : {}),
      });
      if (matches.length >= maxMatches) break;
    }
  }
  return matches;
}
