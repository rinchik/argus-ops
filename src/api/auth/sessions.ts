import { createHash, randomBytes } from 'node:crypto';

/**
 * Browser session tokens (task 02.1). Raw tokens exist only in
 * the client cookie; storage and lookup use the SHA-256 hash.
 */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
