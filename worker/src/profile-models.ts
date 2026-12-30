import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Authoritative Pi profile model catalog (P.1a).
 *
 * The shared profile's `models.json` + `settings.json` are the
 * single source of truth for which local models exist. This
 * module reads them (never the host Ollama or a hardcoded
 * list), keeps only providers whose base URL is a configured
 * local endpoint (loopback equivalents map through the Docker
 * gateway host), and strips credentials / command-valued
 * fields before anything leaves the worker. Pi's own
 * `get_available_models` remains the execution-time check;
 * this catalog is what the browser selector, gateway scope
 * derivation, and prompt-time validation share.
 */

export interface ProfileModel {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly input?: readonly string[];
  /** Levels whose thinkingLevelMap entry is non-null, in
   *  canonical order. Absent when the model defines no map
   *  (Pi then reports its own availability at runtime). */
  readonly thinkingLevels?: readonly string[];
  readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
  readonly available: true;
}

export interface ProfileModelCatalog {
  readonly models: readonly ProfileModel[];
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly defaultThinkingLevel?: string;
  readonly enabledModels?: readonly string[];
  readonly packages: readonly string[];
  /** True when models.json existed and parsed; false means
   *  callers must fall back to the legacy env allowlist. */
  readonly fromProfile: boolean;
}

function normalizeEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      parsed.hostname = 'host.docker.internal';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return url.replace(/\/+$/, '');
  }
}

function isPrivateHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === 'host.docker.internal' || hostname === '::1') {
    return true;
  }
  if (hostname.startsWith('127.')) return true;
  const parts = hostname.split('.');
  if (parts.length === 4 && parts.every((p) => /^\d+$/.test(p))) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function endpointAllowed(
  baseUrl: string | undefined,
  allowedEndpoints: readonly string[],
): boolean {
  if (!baseUrl) return false;
  if (allowedEndpoints.length > 0) {
    const wanted = new Set(allowedEndpoints.map(normalizeEndpoint));
    return wanted.has(normalizeEndpoint(baseUrl));
  }
  try {
    return isPrivateHost(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function loadProfileModelCatalog(
  agentDir: string,
  allowedEndpoints: readonly string[] = [],
): ProfileModelCatalog {
  const empty: ProfileModelCatalog = { models: [], packages: [], fromProfile: false };
  const modelsPath = join(agentDir, 'models.json');
  if (!existsSync(modelsPath)) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(modelsPath, 'utf8')) as unknown;
  } catch {
    return empty;
  }
  const providers = (parsed as { providers?: unknown }).providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return empty;

  const models: ProfileModel[] = [];
  for (const [providerName, entry] of Object.entries(providers as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const provider = entry as Record<string, unknown>;
    const baseUrl = str(provider['baseUrl']);
    if (!endpointAllowed(baseUrl, allowedEndpoints)) continue;
    const api = str(provider['api']);
    const rawModels = provider['models'];
    if (!Array.isArray(rawModels)) continue;
    for (const raw of rawModels) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const model = raw as Record<string, unknown>;
      const id = str(model['id']);
      if (!id) continue;
      const input = Array.isArray(model['input'])
        ? model['input'].filter((v): v is string => typeof v === 'string')
        : undefined;
      const rawMap = model['thinkingLevelMap'];
      const thinkingLevelMap =
        rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)
          ? Object.fromEntries(
              Object.entries(rawMap as Record<string, unknown>).filter(
                (entry): entry is [string, string | null] =>
                  typeof entry[1] === 'string' || entry[1] === null,
              ),
            )
          : undefined;
      const thinkingLevels = thinkingLevelMap
        ? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].filter(
            (level) => thinkingLevelMap[level] !== null && thinkingLevelMap[level] !== undefined,
          )
        : undefined;
      models.push({
        id,
        provider: providerName,
        ...(str(model['name']) ? { name: str(model['name'])! } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(api ? { api } : {}),
        ...(typeof model['reasoning'] === 'boolean' ? { reasoning: model['reasoning'] } : {}),
        ...(num(model['contextWindow']) !== undefined
          ? { contextWindow: num(model['contextWindow'])! }
          : {}),
        ...(num(model['maxTokens']) !== undefined ? { maxTokens: num(model['maxTokens'])! } : {}),
        ...(input && input.length > 0 ? { input } : {}),
        ...(thinkingLevels && thinkingLevels.length > 0 ? { thinkingLevels } : {}),
        ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
        available: true,
      });
    }
  }

  let defaults: Partial<ProfileModelCatalog> = {};
  const settingsPath = join(agentDir, 'settings.json');
  if (existsSync(settingsPath)) {
    try {
      const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
      defaults = {
        ...(str(settings['defaultProvider'])
          ? { defaultProvider: str(settings['defaultProvider'])! }
          : {}),
        ...(str(settings['defaultModel']) ? { defaultModel: str(settings['defaultModel'])! } : {}),
        ...(str(settings['defaultThinkingLevel'])
          ? { defaultThinkingLevel: str(settings['defaultThinkingLevel'])! }
          : {}),
        ...(Array.isArray(settings['enabledModels'])
          ? {
              enabledModels: settings['enabledModels'].filter(
                (v): v is string => typeof v === 'string',
              ),
            }
          : {}),
        ...(Array.isArray(settings['packages'])
          ? { packages: settings['packages'].filter((v): v is string => typeof v === 'string') }
          : {}),
      };
    } catch {
      // Defaults are best-effort metadata; the model list stands.
    }
  }
  return { models, fromProfile: true, packages: [], ...defaults };
}

export function modelInCatalog(
  catalog: ProfileModelCatalog,
  provider: string | undefined,
  modelId: string | undefined,
): boolean {
  if (!modelId) return false;
  return catalog.models.some(
    (m) =>
      m.id === modelId && (provider === undefined || provider === '' || m.provider === provider),
  );
}

/**
 * Resolve a (provider, modelId) pair without splitting a bare
 * model ID at `/`: catalog IDs may themselves contain `/`
 * (e.g. `hf.co/LiquidAI/...`). An explicit provider is used
 * verbatim. Without one, an exact catalog ID match wins (when
 * unique); only then is a first-segment `provider/id` legacy
 * form tried against the catalog. Returns null when ambiguous
 * or unresolvable.
 */
export function resolveModelReference(
  catalog: ProfileModelCatalog,
  provider: string | undefined,
  modelId: string | undefined,
): { provider: string; modelId: string } | null {
  if (!modelId) return null;
  if (provider) return { provider, modelId };
  const exact = catalog.models.filter((m) => m.id === modelId);
  if (exact.length === 1) return { provider: exact[0]!.provider, modelId };
  if (exact.length > 1) return null;
  const slash = modelId.indexOf('/');
  if (slash > 0) {
    const candidate = { provider: modelId.slice(0, slash), modelId: modelId.slice(slash + 1) };
    if (
      catalog.models.some((m) => m.provider === candidate.provider && m.id === candidate.modelId)
    ) {
      return candidate;
    }
  }
  return null;
}
