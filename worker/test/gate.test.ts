import { describe, expect, it } from 'vitest';
import { ToolGate, toolCallDigest, type ToolCall } from '../src/pi-extension/gate.js';

function fakeGrants(approvedDigests: readonly string[]) {
  const remaining = new Set(approvedDigests);
  return {
    consume(digest: string): boolean {
      if (!remaining.has(digest)) return false;
      remaining.delete(digest);
      return true;
    },
  };
}

describe('execution-point gate (04.6)', () => {
  it('auto-allows reviewed safe read tools without a grant', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(gate.evaluate({ toolCallId: '1', name: 'read', args: { path: '/x' } })).toEqual({
      verdict: 'allow',
      reason: 'safe-read',
    });
  });

  it('blocks a destructive effect without a grant', () => {
    const effects: string[] = [];
    const gate = new ToolGate(fakeGrants([]));
    const call: ToolCall = {
      toolCallId: '2',
      name: 'bash',
      args: { command: 'rm -rf /synthetic' },
    };
    const decision = gate.evaluate(call);
    expect(decision.verdict).toBe('deny');
    if (decision.verdict === 'allow') effects.push('DESTRUCTIVE');
    expect(effects).toEqual([]);
  });

  it('allows an approved action exactly once', () => {
    const call: ToolCall = { toolCallId: '3', name: 'edit', args: { path: '/x', content: 'new' } };
    const gate = new ToolGate(fakeGrants([toolCallDigest(call)]));
    expect(gate.evaluate(call)).toEqual({ verdict: 'allow', reason: 'grant' });
    expect(gate.evaluate(call).verdict).toBe('deny');
  });

  it('denies altered arguments against an existing grant', () => {
    const original: ToolCall = {
      toolCallId: '4',
      name: 'edit',
      args: { path: '/x', content: 'safe' },
    };
    const altered: ToolCall = {
      toolCallId: '4',
      name: 'edit',
      args: { path: '/x', content: 'evil' },
    };
    const gate = new ToolGate(fakeGrants([toolCallDigest(original)]));
    expect(gate.evaluate(altered).verdict).toBe('deny');
    expect(gate.evaluate(original).verdict).toBe('allow');
  });

  it('denies unknown extension tools and gates nested calls identically', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(gate.evaluate({ toolCallId: '5', name: 'mystery-ext-tool', args: {} }).verdict).toBe(
      'deny',
    );
    expect(
      gate.evaluate({ toolCallId: '6', name: 'bash', args: { command: 'id' }, nested: true })
        .verdict,
    ).toBe('deny');
  });

  it('digest is key-order independent', () => {
    const a = toolCallDigest({ name: 'edit', args: { b: 1, a: 2 } });
    const b = toolCallDigest({ name: 'edit', args: { a: 2, b: 1 } });
    expect(a).toBe(b);
  });
});
