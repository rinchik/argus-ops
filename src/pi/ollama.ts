import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Best-effort local Ollama connectivity probe for the dashboard.
 *
 * Ollama is a host service reached from inside the container via
 * `host.docker.internal`; probing is purely diagnostic (GET /api/tags),
 * never an inference call. Unavailable is a first-class result, not an error.
 */

export interface OllamaProbeResult {
  readonly available: boolean;
  readonly baseUrl: string | null;
  readonly models: readonly string[];
  readonly error: string | null;
}

/** Strip a trailing `/v1` (OpenAI-compat suffix) from a base URL. */
export function normalizeOllamaBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
}

/** Resolve the Ollama base URL from the agent dir's models.json. */
export function resolveOllamaBaseUrl(agentDir: string | undefined): string | null {
  if (!agentDir) return null;
  try {
    const parsed = JSON.parse(readFileSync(join(agentDir, 'models.json'), 'utf8')) as {
      providers?: Record<string, { baseUrl?: unknown }>;
    };
    const providers = parsed.providers ?? {};
    const ollama = providers['ollama'];
    if (ollama && typeof ollama.baseUrl === 'string') return normalizeOllamaBaseUrl(ollama.baseUrl);
    for (const provider of Object.values(providers)) {
      if (provider && typeof provider.baseUrl === 'string' && provider.baseUrl.includes('11434')) {
        return normalizeOllamaBaseUrl(provider.baseUrl);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function probeOllama(
  baseUrl: string | null,
  options: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<OllamaProbeResult> {
  if (!baseUrl) {
    return { available: false, baseUrl: null, models: [], error: 'no Ollama base URL configured' };
  }
  const fetchFn = options.fetchFn ?? fetch;
  try {
    const response = await fetchFn(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(options.timeoutMs ?? 1500),
    });
    if (!response.ok) {
      return {
        available: false,
        baseUrl,
        models: [],
        error: `ollama returned HTTP ${response.status}`,
      };
    }
    const body = (await response.json()) as { models?: readonly { name?: unknown }[] };
    const models = (body.models ?? [])
      .map((m) => m.name)
      .filter((n): n is string => typeof n === 'string');
    return { available: true, baseUrl, models, error: null };
  } catch (err) {
    return {
      available: false,
      baseUrl,
      models: [],
      error: err instanceof Error ? err.message : 'ollama probe failed',
    };
  }
}
