/**
 * Sensitive-data redaction.
 *
 * Applied to every log record and (when enabled) to execution events stored
 * in the database. Patterns are deliberately conservative: they mask obvious
 * credential shapes rather than trying to be exhaustive. Redaction is
 * best-effort obfuscation, NOT a confidentiality guarantee — operators should
 * still treat stored tool output and logs as sensitive.
 */

export interface RedactionRule {
  readonly name: string;
  readonly pattern: RegExp;
  /** Replacement; `$1`-style backreferences refer to capture groups. */
  readonly replacement: string;
}

export const DEFAULT_REDACTION_RULES: readonly RedactionRule[] = [
  // Discord bot tokens (three-part base64-style JWT shapes) — full token.
  {
    name: 'discord_token',
    pattern: /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}/g,
    replacement: '***redacted:discord-token***',
  },
  // Bearer tokens in headers/text.
  {
    name: 'bearer_token',
    pattern: /\b(bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
    replacement: '$1***redacted:bearer***',
  },
  // key=value / key: value shapes for common secret names.
  {
    name: 'secret_assignment',
    pattern:
      /\b(api[_-]?key|apikey|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|private[_-]?key)(["']?\s*[:=]\s*)(["']?)[^\s"',;}{)]{6,}\3/gi,
    replacement: '$1$2$3***redacted***',
  },
  // AWS access key ids.
  {
    name: 'aws_access_key',
    pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '***redacted:aws-key***',
  },
  // OpenAI/Anthropic-style keys (generic guard even though we are local-only).
  { name: 'sk_key', pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: '***redacted:sk-key***' },
  // Credentials embedded in URLs (scheme://user:pass@host).
  {
    name: 'url_credentials',
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@:]+:[^/\s@]+@/g,
    replacement: '$1***:***@',
  },
];

const MASK = '***redacted***';

/** Redact all secret-like substrings from a single string. */
export function redactText(
  text: string,
  rules: readonly RedactionRule[] = DEFAULT_REDACTION_RULES,
): string {
  let out = text;
  for (const rule of rules) {
    // Copy the regex so stateful /g flags never leak between calls.
    out = out.replace(new RegExp(rule.pattern.source, rule.pattern.flags), rule.replacement);
  }
  return out;
}

/** Recursively redact every string value inside a JSON-compatible structure. */
export function redactValue<T>(value: T, rules?: readonly RedactionRule[]): T {
  if (typeof value === 'string') {
    return redactText(value, rules) as T;
  }
  if (Array.isArray(value)) {
    const arr = value as unknown as unknown[];
    return arr.map((item) => redactValue(item, rules)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      // Also mask values under suspiciously-named keys entirely.
      if (
        /^(authorization|token|apikey|api_key|secret|password)$/i.test(key) &&
        typeof val === 'string'
      ) {
        out[key] = MASK;
      } else {
        out[key] = redactValue(val, rules);
      }
    }
    return out as T;
  }
  return value;
}
