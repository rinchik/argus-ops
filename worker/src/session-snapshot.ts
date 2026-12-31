import { readFileSync } from 'node:fs';
import { resolveSessionFile } from './session-discovery.js';

/**
 * Passive, file-derived snapshot of a session that is not
 * loaded in the Pi process (R.25/R.27 follow-up). Polling
 * `get_state` / `get_session_stats` for another session must
 * never switch Pi — switching reloads the session and
 * rebuilds the provider prefix, invalidating the warm
 * prompt cache of the active session. This reads only the
 * session file on disk and reports the last recorded
 * model / thinking level plus entry counts. Live-only
 * fields (compaction state, context usage) are deliberately
 * absent: callers must treat them as unknown for an
 * inactive session instead of assuming idle.
 */
export interface InactiveSessionSnapshot {
  readonly sessionId: string;
  readonly active: false;
  readonly passive: true;
  readonly model?: { provider: string; id: string };
  readonly thinkingLevel?: string;
  readonly entryCount: number;
  readonly messageCount: number;
  readonly compactionCount: number;
}

export function readInactiveSessionSnapshot(
  sessionDir: string,
  sessionId: string,
): InactiveSessionSnapshot | null {
  const file = resolveSessionFile(sessionDir, sessionId);
  if (!file) return null;
  let model: { provider: string; id: string } | undefined;
  let thinkingLevel: string | undefined;
  let entryCount = 0;
  let messageCount = 0;
  let compactionCount = 0;
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      entryCount += 1;
      // Cheap pre-filter: only lines that can change the
      // snapshot are parsed; most message lines are skipped.
      if (
        !line.includes('"model_change"') &&
        !line.includes('thinking_level_change') &&
        !line.includes('"role":"assistant"') &&
        !line.includes('"role": "assistant"') &&
        !line.includes('"type":"message"') &&
        !line.includes('"type": "message"') &&
        !line.includes('"type":"compaction"') &&
        !line.includes('"type": "compaction"')
      ) {
        continue;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed['type'] === 'model_change') {
        if (typeof parsed['provider'] === 'string' && typeof parsed['modelId'] === 'string') {
          model = { provider: parsed['provider'] as string, id: parsed['modelId'] as string };
        }
      } else if (parsed['type'] === 'thinking_level_change') {
        const level = parsed['thinkingLevel'] ?? parsed['level'];
        if (typeof level === 'string') thinkingLevel = level;
      } else if (parsed['type'] === 'message') {
        messageCount += 1;
        const message = parsed['message'] as Record<string, unknown> | undefined;
        if (message?.['role'] === 'assistant') {
          const modelId = message['model'] ?? message['responseModel'];
          if (typeof modelId === 'string' && typeof message['provider'] === 'string') {
            model = { provider: message['provider'] as string, id: modelId };
          }
        }
      } else if (parsed['type'] === 'compaction') {
        compactionCount += 1;
      }
    }
  } catch {
    return null;
  }
  return {
    sessionId,
    active: false,
    passive: true,
    ...(model ? { model } : {}),
    ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    entryCount,
    messageCount,
    compactionCount,
  };
}
