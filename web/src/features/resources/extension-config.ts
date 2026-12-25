/**
 * Extension configuration validation (task 01.4). Pure and
 * synchronous: returns a list of human-readable problems (empty
 * when valid). Unknown top-level keys are rejected so a typo
 * cannot silently enable an unintended behavior. This validates
 * shape only — no file access, no execution.
 */
const ALLOWED_KEYS = new Set(['name', 'enabled', 'description']);

export function validateExtensionConfig(config: unknown): string[] {
  const problems: string[] = [];
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    return ['Extension config must be an object.'];
  }
  const record = config as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) problems.push(`Unknown key: ${key}.`);
  }
  if (typeof record['name'] !== 'string' || record['name'].trim() === '') {
    problems.push('name must be a non-empty string.');
  }
  if ('enabled' in record && typeof record['enabled'] !== 'boolean') {
    problems.push('enabled must be a boolean when present.');
  }
  if ('description' in record && typeof record['description'] !== 'string') {
    problems.push('description must be a string when present.');
  }
  return problems;
}
