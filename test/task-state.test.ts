import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  isTaskStatus,
  isTerminal,
  TASK_STATUSES,
} from '../src/domain/task.js';

describe('task state machine', () => {
  it('accepts every legal transition', () => {
    expect(canTransition('queued', 'running')).toBe(true);
    expect(canTransition('queued', 'cancelled')).toBe(true);
    expect(canTransition('queued', 'interrupted')).toBe(true);
    expect(canTransition('running', 'completed')).toBe(true);
    expect(canTransition('running', 'failed')).toBe(true);
    expect(canTransition('running', 'cancelled')).toBe(true);
    expect(canTransition('running', 'interrupted')).toBe(true);
  });

  it('rejects every illegal transition', () => {
    expect(canTransition('completed', 'running')).toBe(false);
    expect(canTransition('failed', 'queued')).toBe(false);
    expect(canTransition('cancelled', 'running')).toBe(false);
    expect(canTransition('interrupted', 'running')).toBe(false);
    expect(canTransition('queued', 'completed')).toBe(false);
    expect(canTransition('running', 'queued')).toBe(false);
  });

  it('marks terminal statuses', () => {
    expect(isTerminal('completed')).toBe(true);
    expect(isTerminal('interrupted')).toBe(true);
    expect(isTerminal('queued')).toBe(false);
    expect(isTerminal('running')).toBe(false);
    for (const status of TASK_STATUSES) {
      if (isTerminal(status)) {
        for (const target of TASK_STATUSES) {
          expect(canTransition(status, target)).toBe(false);
        }
      }
    }
  });

  it('assertTransition throws on illegal transitions with a clear message', () => {
    expect(() => assertTransition('completed', 'queued')).toThrow(
      /illegal task transition: completed -> queued/,
    );
    expect(() => assertTransition('queued', 'running')).not.toThrow();
  });

  it('validates status strings', () => {
    expect(isTaskStatus('queued')).toBe(true);
    expect(isTaskStatus('weird')).toBe(false);
    expect(isTaskStatus(null)).toBe(false);
    expect(isTaskStatus(42)).toBe(false);
  });
});
