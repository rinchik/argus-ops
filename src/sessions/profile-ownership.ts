import { createHash } from 'node:crypto';
import type { Store } from '../db/store.js';
import { TaskError } from '../core/errors.js';

/**
 * Profile-wide ownership coordination (task 04.8). The
 * controller journal is admission/audit; the cooperative
 * fence is exclusion. Both must agree before dispatch.
 * Live access stays disabled in this card: the service is
 * exercised only against a fake fence. Uncertain state is
 * terminal until an explicit owner action reconciles it.
 */
export interface OwnershipFence {
  acquire(owner: 'browser' | 'cli', nonce: string): boolean;
  release(owner: 'browser' | 'cli', nonce: string): boolean;
  current(): { owner: 'browser' | 'cli'; nonce: string } | null;
}

export function hashNonce(nonce: string): string {
  return createHash('sha256').update(nonce, 'utf8').digest('hex');
}

export class ProfileOwnership {
  /** Nonce of the last successful acquire on this instance,
   *  needed to release a nonce-checked fence. The journal
   *  only stores the hash. */
  private heldNonce: string | null = null;

  constructor(
    private readonly store: Store,
    private readonly fence: OwnershipFence,
  ) {}

  state() {
    return this.store.getProfileOwnership();
  }

  acquire(owner: 'browser' | 'cli', nonce: string): { epoch: number } {
    const current = this.store.getProfileOwnership();
    if (current.state !== 'released') {
      throw new TaskError(
        'ownership_not_released',
        `profile is ${current.state}; acquire requires released`,
      );
    }
    if (!this.fence.acquire(owner, nonce)) {
      this.markUncertain('fence acquisition failed');
      throw new TaskError('fence_unavailable', 'cooperative fence rejected acquisition');
    }
    const next = this.store.setProfileOwnership('released', {
      state: owner,
      nonceHash: hashNonce(nonce),
      owner,
    });
    if (!next) {
      this.fence.release(owner, nonce);
      this.markUncertain('journal transition raced');
      throw new TaskError('ownership_conflict', 'journal transition raced');
    }
    this.heldNonce = nonce;
    return { epoch: next.epoch };
  }

  release(): void {
    const current = this.store.getProfileOwnership();
    if (current.state === 'released') return;
    if (current.state === 'uncertain') {
      throw new TaskError(
        'ownership_uncertain',
        'uncertain ownership requires explicit reconciliation',
      );
    }
    const owner = current.state;
    // A false here means the fence was lost, which must
    // surface as uncertain, not released.
    const nonce = this.heldNonce ?? current.nonce_hash ?? '';
    if (!this.fence.release(owner, nonce)) {
      this.markUncertain('fence release failed');
      throw new TaskError('fence_release_failed', 'fence release failed; state marked uncertain');
    }
    this.heldNonce = null;
    const next = this.store.setProfileOwnership(owner, { state: 'released' });
    if (!next) this.markUncertain('journal transition raced');
  }

  markUncertain(reason: string): void {
    const current = this.store.getProfileOwnership();
    if (current.state !== 'uncertain') {
      this.store.setProfileOwnership(current.state, { state: 'uncertain' });
    }
    void reason;
  }

  canDispatch(): boolean {
    const current = this.store.getProfileOwnership();
    if (current.state !== 'browser') return false;
    const held = this.fence.current();
    return held?.owner === 'browser' && current.nonce_hash !== null;
  }
}
