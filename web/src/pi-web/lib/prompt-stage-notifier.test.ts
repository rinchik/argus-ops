import { describe, expect, it } from 'vitest';
import { PromptStageNotifier } from './prompt-stage-notifier';

describe('PromptStageNotifier', () => {
  it('notifies exactly once across prompt_done then agent_settled', () => {
    const notifier = new PromptStageNotifier();
    let calls = 0;
    const notify = (runId: number) => {
      if (notifier.claim(runId)) calls += 1;
    };
    notify(1); // prompt_done
    notify(1); // agent_settled fallback
    notify(1); // duplicate prompt_done frame
    expect(calls).toBe(1);
  });

  it('notifies on lone settlement when prompt_done was missed', () => {
    const notifier = new PromptStageNotifier();
    expect(notifier.claim(7)).toBe(true);
    expect(notifier.claim(7)).toBe(false);
  });

  it('notifies again for a new run (retry / follow-up)', () => {
    const notifier = new PromptStageNotifier();
    expect(notifier.claim(1)).toBe(true);
    expect(notifier.claim(2)).toBe(true);
    expect(notifier.claim(2)).toBe(false);
    expect(notifier.wasNotified(2)).toBe(true);
    expect(notifier.wasNotified(1)).toBe(true);
  });

  it('never re-notifies a delayed older run after a newer run claims', () => {
    const notifier = new PromptStageNotifier();
    expect(notifier.claim(1)).toBe(true);
    expect(notifier.claim(2)).toBe(true);
    // Stale prompt_done/agent_settled frame for run 1 arriving
    // during run 2 must not fire a second completion.
    expect(notifier.claim(1)).toBe(false);
    expect(notifier.wasNotified(1)).toBe(true);
  });

  it('reports whether a run already notified', () => {
    const notifier = new PromptStageNotifier();
    expect(notifier.wasNotified(1)).toBe(false);
    notifier.claim(1);
    expect(notifier.wasNotified(1)).toBe(true);
  });
});
