import { describe, expect, it } from 'vitest';
import { buildContextBlock } from '../src/tasks/context.js';
import type { MessageRow } from '../src/db/store.js';

let nextId = 0;
function msg(partial: Partial<MessageRow>): MessageRow {
  nextId += 1;
  return {
    id: nextId,
    conversation_id: 'conv-1',
    task_id: 'task-1',
    role: 'user',
    content: '',
    created_at: '2026-12-21T10:00:00.000Z',
    direction: 'inbound',
    kind: 'task',
    sender_id: null,
    sender_display_name: null,
    external_message_id: null,
    sent_at: null,
    ...partial,
  };
}

const opts = { currentTaskId: 'current', maxMessages: 8, maxBytes: 4096 };

describe('buildContextBlock', () => {
  it('renders eligible history oldest-first with a history-not-instructions header', () => {
    const block = buildContextBlock(
      [
        msg({ id: 3, task_id: 't2', role: 'assistant', kind: 'result', content: 'answer two' }),
        msg({ id: 2, task_id: 't2', role: 'user', kind: 'task', content: 'question two' }),
        msg({ id: 1, task_id: 't1', role: 'assistant', kind: 'result', content: 'answer one' }),
      ],
      opts,
    );
    expect(block).toContain('not instructions');
    expect(block?.indexOf('answer one')).toBeLessThan(block?.indexOf('question two') ?? 0);
    expect(block).toContain('user: question two');
    expect(block).toContain('assistant: answer two');
  });

  it('excludes the current task and command/ack/progress/system noise', () => {
    const block = buildContextBlock(
      [
        msg({ task_id: 'current', content: 'current prompt' }),
        msg({ kind: 'command', content: '!status' }),
        msg({ role: 'assistant', kind: 'command', content: 'No tasks yet.' }),
        msg({ role: 'assistant', kind: 'ack', content: 'Task accepted.' }),
        msg({ role: 'assistant', kind: 'progress', content: 'Running tool: bash' }),
        msg({ role: 'system', kind: 'system', content: 'sys' }),
        msg({ task_id: 't1', content: 'real question' }),
      ],
      opts,
    );
    expect(block).toContain('real question');
    expect(block).not.toContain('current prompt');
    expect(block).not.toContain('!status');
    expect(block).not.toContain('Running tool');
  });

  it('caps at maxMessages, keeping the newest', () => {
    // Newest-first input: q5 is newest, q0 oldest.
    const messages = Array.from({ length: 6 }, (_, i) =>
      msg({ id: i + 1, task_id: `t${i}`, content: `q${i}` }),
    ).reverse();
    const block = buildContextBlock(messages, { ...opts, maxMessages: 2 });
    expect(block).toContain('q5');
    expect(block).toContain('q4');
    expect(block).not.toContain('q0');
  });

  it('drops oldest history when the byte budget is exceeded', () => {
    const block = buildContextBlock(
      [msg({ task_id: 't2', content: 'new' }), msg({ task_id: 't1', content: 'old' })],
      { ...opts, maxBytes: 150 },
    );
    expect(block).toContain('user: new');
    expect(block).not.toContain('user: old');
  });

  it('truncates the newest entry rather than dropping all context when it alone exceeds the budget', () => {
    const big = 'x'.repeat(200);
    const block = buildContextBlock([msg({ task_id: 't2', content: big })], {
      ...opts,
      maxBytes: 200,
    });
    expect(block).toContain('user: xxx');
    expect(block).not.toContain(big);
  });

  it('returns null for disabled budgets and empty history', () => {
    expect(buildContextBlock([msg({})], { ...opts, maxMessages: 0 })).toBeNull();
    expect(buildContextBlock([], opts)).toBeNull();
  });
});
