import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Store } from '../db/store.js';

/**
 * Bridge identity enrollment (task 04.9e). The listener only
 * accepts certificates whose SHA-256 fingerprint is enrolled;
 * enrollment is an explicit operator action via a JSON file
 * (mounted read-only), never automatic. Re-running upserts.
 */
const EnrollmentSchema = z.object({
  fingerprint: z.string().min(1).max(128),
  role: z.enum(['bridge-client', 'execution-client', 'execution-server']),
  label: z.string().min(1).max(200),
  workerId: z.string().min(1).max(200).optional(),
  epoch: z.number().int().min(0).max(1_000_000).optional(),
});

export function enrollBridgeIdentitiesFromFile(store: Store, filePath: string): number {
  const parsed = z.array(EnrollmentSchema).safeParse(JSON.parse(readFileSync(filePath, 'utf8')));
  if (!parsed.success) {
    throw new Error(`invalid bridge identities file ${filePath}: ${parsed.error.message}`);
  }
  for (const entry of parsed.data) {
    store.enrollBridgeIdentity(entry);
  }
  return parsed.data.length;
}
