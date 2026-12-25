/**
 * Extension RPC dialogs (task 05.7). Requests correlate
 * by exact id + epoch; forged or stale answers are
 * rejected. Authorization dialogs are a distinct kind and
 * never treated as tool confirmations. A reconnect drops
 * all pending dialogs (abort, no replay).
 */
export type DialogKind =
  'select' | 'confirm' | 'input' | 'notify' | 'status' | 'widget' | 'authorization';

export interface DialogRequest {
  readonly id: string;
  readonly kind: DialogKind;
  readonly epoch: number;
  readonly title: string;
  readonly options?: readonly string[];
}

export class DialogManager {
  private pending = new Map<string, DialogRequest>();

  request(input: DialogRequest): DialogRequest {
    this.pending.set(input.id, input);
    return input;
  }

  pendingList(): readonly DialogRequest[] {
    return [...this.pending.values()];
  }

  answer(id: string, epoch: number, _answer: unknown): { ok: boolean; reason?: string } {
    const dialog = this.pending.get(id);
    if (!dialog) return { ok: false, reason: 'unknown dialog' };
    if (dialog.epoch !== epoch) return { ok: false, reason: 'epoch mismatch' };
    if (dialog.kind === 'authorization') {
      return { ok: false, reason: 'authorization dialogs require the approval flow' };
    }
    this.pending.delete(id);
    return { ok: true };
  }

  abortAll(reason = 'reconnect'): number {
    const count = this.pending.size;
    this.pending.clear();
    void reason;
    return count;
  }
}
