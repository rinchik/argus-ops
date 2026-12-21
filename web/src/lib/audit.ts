import type { AuditEntry } from '../api/types.js';

export interface AuditFilters {
  kind: string;
  origin: string;
  status: string;
  model: string;
  search: string;
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

/** Client-side refinement of server-filtered audit entries (tests + UX). */
export function filterAuditEntries(
  entries: readonly AuditEntry[],
  filters: AuditFilters,
): AuditEntry[] {
  const needle = filters.search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filters.kind && entry.kind !== filters.kind) return false;
    if (filters.origin && entry.origin !== filters.origin) return false;
    if (filters.status && entry.status !== filters.status) return false;
    if (filters.model && entry.model !== filters.model) return false;
    if (needle) {
      const haystack =
        `${entry.event_type} ${entry.kind} ${entry.origin} ${entry.status ?? ''} ${JSON.stringify(entry.payload)}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

/**
 * Human summary that never confuses a model claim with a tool result.
 * Tool results come only from tool_execution_end payloads.
 */
export function auditSummary(entry: AuditEntry): string {
  const payload = (entry.payload ?? {}) as Record<string, unknown>;
  if (entry.event_type === 'tool_execution_start') {
    return `Tool ${str(payload['toolName'], 'unknown')} started${payload['args'] ? ' with arguments' : ''} — execution in progress.`;
  }
  if (entry.event_type === 'tool_execution_end') {
    const duration =
      typeof payload['durationMs'] === 'number' ? ` in ${payload['durationMs']} ms` : '';
    return `Tool ${str(payload['toolName'], 'unknown')} finished${duration}${payload['isError'] === true ? ' with an error' : ''} — this is an actual tool result.`;
  }
  if (entry.event_type === 'status_transition') {
    return `Task ${str(payload['from_status'], '∅')} → ${str(payload['to_status'], '?')}${typeof payload['reason'] === 'string' ? ` (${payload['reason']})` : ''}.`;
  }
  if (entry.event_type === 'approval') {
    return `Approval ${str(payload['action'], '?')} — ${entry.status ?? 'pending'}.`;
  }
  if (entry.kind === 'model') {
    return 'Model-generated content (text / reasoning stream) — not evidence of any tool execution.';
  }
  return `${entry.event_type} — ${entry.kind} event.`;
}

export function distinctValues<T extends string | null | undefined>(
  entries: readonly { [key: string]: T }[],
  key: string,
): string[] {
  const values = new Set<string>();
  for (const entry of entries) {
    const value = entry[key];
    if (typeof value === 'string' && value) values.add(value);
  }
  return [...values].sort();
}
