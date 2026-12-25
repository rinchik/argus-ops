import { createHash } from 'node:crypto';

/**
 * Opaque native session references (task 05.1). Refs are a
 * one-way hash of the native session id: stable across
 * restarts, never reveal the native id or file path, and
 * cannot be guessed or enumerated.
 */
export function refForNativeId(nativeId: string): string {
  return 'ns_' + createHash('sha256').update(nativeId, 'utf8').digest('base64url').slice(0, 24);
}
