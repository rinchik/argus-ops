import { describe, expect, it } from 'vitest';
import { auditSummary, filterAuditEntries } from './audit.js';
import type { AuditEntry } from '../api/types.js';

const entry = (partial: Partial<AuditEntry>): AuditEntry => ({
  kind: 'execution',
  origin: 'system',
  event_type: 'agent_start',
  at: '2026-01-01T00:00:00.000Z',
  task_id: null,
  execution_id: null,
  conversation_id: null,
  model: null,
  status: null,
  payload: {},
  ...partial,
});

describe('audit helpers', () => {
  it('filters by kind, origin, status and search text', () => {
    const entries = [
      entry({
        kind: 'tool',
        origin: 'tool',
        event_type: 'tool_execution_end',
        payload: { toolName: 'ls' },
      }),
      entry({
        kind: 'model',
        origin: 'model',
        event_type: 'message_update',
        payload: { delta: 'I ran ls' },
      }),
    ];
    expect(
      filterAuditEntries(entries, { kind: 'tool', origin: '', status: '', model: '', search: '' }),
    ).toHaveLength(1);
    expect(
      filterAuditEntries(entries, { kind: '', origin: 'model', status: '', model: '', search: '' }),
    ).toHaveLength(1);
    expect(
      filterAuditEntries(entries, { kind: '', origin: '', status: '', model: '', search: 'ls' }),
    ).toHaveLength(2);
  });

  it('never presents model text as a tool result in summaries', () => {
    const model = entry({
      kind: 'model',
      origin: 'model',
      event_type: 'message_update',
      payload: {},
    });
    expect(auditSummary(model)).toMatch(/not evidence/i);
    const tool = entry({
      kind: 'tool',
      origin: 'tool',
      event_type: 'tool_execution_end',
      payload: { toolName: 'ls', durationMs: 42, isError: false },
    });
    expect(auditSummary(tool)).toMatch(/actual tool result/);
    expect(auditSummary(tool)).toContain('42 ms');
  });
});
