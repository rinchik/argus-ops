import type { ProfileModel } from './profile-models.js';

/**
 * Automatic local title-model selection (chat reliability
 * recovery, "Automatic local title selection").
 *
 * The worker — never the browser — picks the most efficient
 * *available* local model for one short title call. Ranking is
 * by expected elapsed time to a valid title: observed title
 * latency when known, otherwise installed model bytes (warm
 * models discounted, reasoning models penalised for their
 * generation overhead), falling back to the parameter count
 * when only metadata from the catalog is available. Ties break
 * deterministically by provider then exact model id. Nothing
 * here benchmarks, races, pre-warms or unloads models, and no
 * model id is hardcoded.
 */

export interface InstalledModelInfo {
  /** Installed name exactly as the local server reports it. */
  readonly name: string;
  readonly sizeBytes?: number;
  /** e.g. "2.7B", "8.5B", "27.3B" — blank when unknown. */
  readonly parameterSize?: string;
  /** True when a completion capability is declared. */
  readonly completion?: boolean;
  /** Server digest, used to invalidate cached observations. */
  readonly digest?: string;
}

export interface TitleSelectionInventory {
  /** Installed models by their exact installed name. */
  readonly installed: readonly InstalledModelInfo[];
  /** Installed names currently resident (warm), if known. */
  readonly warm?: ReadonlySet<string>;
  /** True when inventory came from a successful metadata read.
   *  When false the catalog alone is used: metadata is an
   *  optional narrowing signal, never a gate. */
  readonly fromMetadata: boolean;
}

export interface TitleObservation {
  readonly latencyMs: number;
  readonly warm: boolean;
  /** Inventory digest the observation was taken against. */
  readonly digest?: string;
}

export interface TitleCandidate {
  readonly model: ProfileModel;
  readonly installedName?: string;
  readonly warm: boolean;
  readonly score: number;
}

/** Observed title latency per `provider/id`, in worker
 *  memory only. A digest change drops the entry so a
 *  replaced model revision is re-ranked on fresh evidence. */
export const titleObservations = new Map<string, TitleObservation>();

export function recordTitleObservation(
  model: ProfileModel,
  installedName: string | undefined,
  latencyMs: number,
  warm: boolean,
  digest?: string,
): void {
  titleObservations.set(`${model.provider}/${model.id}`, {
    latencyMs,
    warm,
    ...(digest ? { digest } : {}),
  });
}

export function clearTitleObservations(): void {
  titleObservations.clear();
}

function hasTag(id: string): boolean {
  const lastSegment = id.slice(id.lastIndexOf('/') + 1);
  return lastSegment.includes(':');
}

/** Resolve a catalog id to an installed name. Exact match
 *  wins; an unambiguous implicit `:latest` is accepted only
 *  when the catalog id carries no tag and no exact match
 *  exists. Returns undefined when not installed. */
export function matchInstalled(
  catalogId: string,
  installed: readonly InstalledModelInfo[],
): InstalledModelInfo | undefined {
  const exact = installed.find((entry) => entry.name === catalogId);
  if (exact) return exact;
  if (!hasTag(catalogId)) {
    const implicit = installed.find((entry) => entry.name === `${catalogId}:latest`);
    if (implicit) return implicit;
  }
  return undefined;
}

export function parseParameterCount(parameterSize: string | undefined): number | undefined {
  if (!parameterSize) return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*([bBmM])$/.exec(parameterSize.trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  return match[2]?.toLowerCase() === 'b' ? value * 1e9 : value * 1e6;
}

function baseCost(model: ProfileModel, info: InstalledModelInfo | undefined): number {
  if (info?.sizeBytes && info.sizeBytes > 0) return info.sizeBytes;
  const params = parseParameterCount(info?.parameterSize);
  if (params) return params;
  // No size evidence at all: rank below every sized model but
  // keep a deterministic order via the context window, then id.
  return 1e12 + (model.contextWindow ?? 0);
}

/** Score a candidate; lower is cheaper to a valid title. */
export function scoreTitleCandidate(
  model: ProfileModel,
  info: InstalledModelInfo | undefined,
  warm: boolean,
): number {
  const observation = titleObservations.get(`${model.provider}/${model.id}`);
  // Only a genuinely fast observed title is evidence of
  // efficiency. A slow first call is usually a one-off cold
  // load; treating it as permanent evidence would rank the
  // smallest model below every larger one for the process
  // lifetime.
  if (
    observation &&
    observation.latencyMs < 20_000 &&
    (!observation.digest || !info?.digest || observation.digest === info.digest)
  ) {
    // Observed latency (seconds) scaled onto the byte-cost
    // axis so one fast observation can beat a cold load.
    return observation.latencyMs * 1_000_000;
  }
  let score = baseCost(model, info);
  // A resident model skips the cold load; discount it, but a
  // very large warm model still loses to a small cold one.
  if (warm) score *= 0.35;
  // Reasoning models spend generation budget thinking before
  // the title; deprioritise without excluding them.
  if (model.reasoning) score += 3_000_000_000;
  return score;
}

function isTextCompletion(model: ProfileModel, info: InstalledModelInfo | undefined): boolean {
  if (info && info.completion === false) return false;
  if (model.input && !model.input.includes('text')) return false;
  return true;
}

export function rankTitleCandidates(
  catalogModels: readonly ProfileModel[],
  inventory: TitleSelectionInventory,
): TitleCandidate[] {
  const candidates: TitleCandidate[] = [];
  for (const model of catalogModels) {
    if (!model.baseUrl) continue;
    const info = inventory.fromMetadata
      ? matchInstalled(model.id, inventory.installed)
      : undefined;
    if (inventory.fromMetadata && !info) continue;
    if (!isTextCompletion(model, info)) continue;
    const warm = info ? (inventory.warm?.has(info.name) ?? false) : false;
    candidates.push({
      model,
      ...(info ? { installedName: info.name } : {}),
      warm,
      score: scoreTitleCandidate(model, info, warm),
    });
  }
  candidates.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.model.provider !== b.model.provider) return a.model.provider.localeCompare(b.model.provider);
    return a.model.id.localeCompare(b.model.id);
  });
  return candidates;
}

/** The single best candidate, or undefined when no local
 *  text-completion model is eligible. */
export function selectTitleModel(
  catalogModels: readonly ProfileModel[],
  inventory: TitleSelectionInventory,
): TitleCandidate | undefined {
  return rankTitleCandidates(catalogModels, inventory)[0];
}
