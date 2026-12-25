import { describe, expect, it } from 'vitest';
import { DialogManager } from '../src/dialogs.js';

describe('DialogManager (05.7)', () => {
  it('correlates answers by id and epoch, rejects forged and authorization answers', () => {
    const manager = new DialogManager();
    manager.request({ id: 'd-1', kind: 'confirm', epoch: 2, title: 'Proceed?' });
    manager.request({ id: 'd-2', kind: 'authorization', epoch: 2, title: 'Approve action' });
    expect(manager.answer('d-1', 1, true)).toMatchObject({ ok: false });
    expect(manager.answer('d-1', 2, true)).toEqual({ ok: true });
    expect(manager.answer('d-2', 2, true)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/approval/),
    });
    expect(manager.answer('forged', 2, true)).toMatchObject({ ok: false });
  });

  it('aborts all pending dialogs on reconnect', () => {
    const manager = new DialogManager();
    manager.request({ id: 'd-3', kind: 'input', epoch: 1, title: 'Name?' });
    expect(manager.abortAll()).toBe(1);
    expect(manager.pendingList()).toEqual([]);
  });
});
