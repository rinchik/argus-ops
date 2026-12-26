import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Worker-side cooperative fence + durable journal verification
 * (task 04.9b2). The worker reads the actual shared coordination
 * directory on every check — never environment snapshots:
 *
 *   <fenceDir>/lock/owner.json   cooperative fence record
 *                                ({ owner, nonce, generation })
 *   <fenceDir>/journal.json      durable ownership journal written
 *                                by the controller on each transition
 *                                ({ state, epoch, nonceHash, owner })
 *
 * Access requires journal state `browser`, a browser-owned fence
 * record whose nonce hashes to the journal nonce hash, and (when a
 * request epoch is given) an exact epoch match. Missing, malformed,
 * mismatched, or uncertain state fails closed.
 */
export interface OwnershipJournal {
  readonly state: 'released' | 'browser' | 'cli' | 'uncertain';
  readonly epoch: number;
  readonly nonceHash: string | null;
  readonly owner: string | null;
}

export interface FenceRecord {
  readonly owner: 'browser' | 'cli';
  readonly nonce: string;
  readonly generation: number;
}

export function hashNonce(nonce: string): string {
  return createHash('sha256').update(nonce, 'utf8').digest('hex');
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function readFenceRecord(fenceDir: string): FenceRecord | null {
  const record = readJson<Partial<FenceRecord>>(join(fenceDir, 'lock', 'owner.json'));
  if (
    !record ||
    (record.owner !== 'browser' && record.owner !== 'cli') ||
    typeof record.nonce !== 'string' ||
    typeof record.generation !== 'number'
  ) {
    return null;
  }
  return record as FenceRecord;
}

export function readOwnershipJournal(fenceDir: string): OwnershipJournal | null {
  const journal = readJson<Partial<OwnershipJournal>>(join(fenceDir, 'journal.json'));
  if (!journal || !Number.isInteger(journal.epoch)) return null;
  if (
    journal.state !== 'released' &&
    journal.state !== 'browser' &&
    journal.state !== 'cli' &&
    journal.state !== 'uncertain'
  ) {
    return null;
  }
  return journal as OwnershipJournal;
}

export function validateOwnership(
  fenceDir: string,
  expectedEpoch?: number,
): boolean {
  const journal = readOwnershipJournal(fenceDir);
  const fence = readFenceRecord(fenceDir);
  if (!journal || !fence) return false;
  if (journal.state !== 'browser' || fence.owner !== 'browser') return false;
  if (!journal.nonceHash || hashNonce(fence.nonce) !== journal.nonceHash) return false;
  if (expectedEpoch !== undefined && expectedEpoch !== journal.epoch) return false;
  return true;
}

/** Fresh-read lease check for the execution server / pre-spawn gate. */
export function fenceLeaseCheck(fenceDir: string): (expectedEpoch?: number) => boolean {
  return (expectedEpoch) => validateOwnership(fenceDir, expectedEpoch);
}
