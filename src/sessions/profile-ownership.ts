import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Store, ProfileOwnershipRow } from '../db/store.js';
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
  /** Set while a release is draining the worker; dispatch is
   *  denied immediately (04.9e2). */
  private releasing = false;

  constructor(
    private readonly store: Store,
    private readonly fence: OwnershipFence,
    /** Durable journal file the worker reads (04.9b2). Optional. */
    private readonly journalFile?: string,
  ) {}

  /** Atomically mirror the DB journal row for the worker. */
  private writeJournal(row: ProfileOwnershipRow): void {
    if (!this.journalFile) return;
    mkdirSync(dirname(this.journalFile), { recursive: true });
    const tmp = `${this.journalFile}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({
        state: row.state,
        epoch: row.epoch,
        nonceHash: row.nonce_hash,
        owner: row.owner,
        updatedAt: row.updated_at,
      }),
    );
    renameSync(tmp, this.journalFile);
  }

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
      // A cooperating host CLI can hold the fence while the
      // controller's journal is released. Being in use is a
      // normal handoff condition, not a failed ownership state.
      if (owner === 'browser' && this.fence.current()?.owner === 'cli') {
        throw new TaskError('profile_in_use', 'profile is currently in use by the CLI');
      }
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
    this.writeJournal(next);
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
    else this.writeJournal(next);
  }

  markUncertain(reason: string): void {
    const current = this.store.getProfileOwnership();
    if (current.state !== 'uncertain') {
      const next = this.store.setProfileOwnership(current.state, { state: 'uncertain' });
      if (next) this.writeJournal(next);
    }
    void reason;
  }

  beginRelease(): void {
    this.releasing = true;
  }

  abortRelease(): void {
    this.releasing = false;
  }

  canDispatch(): boolean {
    if (this.releasing) return false;
    const current = this.store.getProfileOwnership();
    if (current.state !== 'browser') return false;
    const held = this.fence.current();
    return (
      held?.owner === 'browser' &&
      current.nonce_hash !== null &&
      hashNonce(held.nonce) === current.nonce_hash
    );
  }
}
