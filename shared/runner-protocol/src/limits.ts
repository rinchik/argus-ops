/**
 * Hard protocol limits (task 03.1). Enforced before any handler
 * runs; oversized or malformed envelopes are rejected, never
 * truncated or coerced.
 */
export const PROTOCOL_VERSION = 1 as const;

export const LIMITS = {
  /** Maximum serialized envelope size in bytes. */
  maxEnvelopeBytes: 1_000_000,
  /** Maximum prompt text length in characters (Unicode code points counted as UTF-16 units, as JS strings). */
  maxPromptChars: 100_000,
  /** Maximum number of entries in a single discover response. */
  maxDiscoverEntries: 500,
  /** Maximum length of an id, name, or label field. */
  maxIdChars: 200,
  /** Maximum event batch delivered in one response. */
  maxEventBatch: 200,
} as const;

export function envelopeExceedsLimit(text: string): boolean {
  return Buffer.byteLength(text, 'utf8') > LIMITS.maxEnvelopeBytes;
}
