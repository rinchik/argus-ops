import { createHash } from 'node:crypto';

/**
 * Canonical approval digest (04.9e7b). Must produce the same
 * value as the worker's toolCallDigest for the same
 * tool+args: SHA-256 of JSON with recursively sorted keys.
 * Used to bind a durable approval to the exact action the
 * blocking gate will later consume.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

export function approvalDigest(name: string, args: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify({ name, args: canonicalize(args) }), 'utf8')
    .digest('hex');
}
