import { request as httpRequest } from 'node:http';
import { readSessionHistory } from './session-history.js';
import { loadProfileModelCatalog, type ProfileModel } from './profile-models.js';
import {
  rankTitleCandidates,
  recordTitleObservation,
  type InstalledModelInfo,
  type TitleSelectionInventory,
} from './title-selection.js';

/**
 * Native session title generation. Calls a local model directly
 * through the egress proxy with a bounded excerpt of the
 * selected branch of the native session. It never prompts Pi, so
 * no conversation entry, chat-model change, or tool execution
 * occurs; the caller persists the result with set_session_name.
 *
 * With no explicit model the most efficient available local
 * model is selected automatically from the endpoint-filtered
 * profile catalog (see title-selection.ts). An explicit model
 * is used verbatim when it is in the catalog. At most one
 * alternative is tried after a definite failure.
 */

/** Profile catalogs list host loopback endpoints (127.0.0.1);
 *  the worker reaches the host only via the Docker gateway
 *  hostname, which is also the egress allowlist entry. */
function workerReachableEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      parsed.hostname = 'host.docker.internal';
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

const TITLE_HTTP_TIMEOUT_MS = 50_000;
const METADATA_TIMEOUT_MS = 3_000;
const METADATA_CACHE_MS = 60_000;
const MAX_ATTEMPTS = 2;

let metadataCache: { at: number; inventory: TitleSelectionInventory } | null = null;

export function clearTitleMetadataCache(): void {
  metadataCache = null;
}

export function boundedSessionExcerpt(sessionDir: string, sessionId: string): string {
  // Titles come from the opening messages of the selected
  // branch only — never sibling branches, thinking, or tool
  // payloads. readSessionHistory without includeAllBranches
  // returns the selected ancestry; fromStart takes its head.
  const history = readSessionHistory(sessionDir, sessionId, { limit: 20, fromStart: true });
  if (!history) throw new Error('session not found');
  const parts: string[] = [];
  let used = 0;
  for (const entry of history.entries) {
    if (used >= 2000) break;
    if (entry.role !== 'user' && entry.role !== 'assistant') continue;
    for (const block of entry.content ?? []) {
      if (block['type'] !== 'text' || typeof block['text'] !== 'string') continue;
      const text = block['text'].trim();
      if (!text) continue;
      const chunk = `${entry.role}: ${text.slice(0, 2000 - used)}`;
      parts.push(chunk);
      used += chunk.length;
      if (used >= 2000) break;
    }
  }
  if (parts.length === 0) throw new Error('session has no messages to title');
  return parts.join('\n');
}

export function validateTitle(raw: string): string {
  // Some local models leak a <think> block into `content`;
  // the title, when present, follows it. Drop think blocks
  // (closed or truncated by the token cap) before judging.
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ');
  const title = withoutThink
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
  // A title is one short line: reject multi-sentence dumps the
  // model sometimes returns despite the instruction.
  if (!title || title.length > 80 || title.split('. ').length > 2) {
    throw new Error('title model returned an invalid title');
  }
  return title;
}

interface ProxyResponse {
  readonly statusCode: number;
  readonly body: string;
}

function requestViaProxy(
  proxyUrl: string,
  targetUrl: string,
  method: 'GET' | 'POST',
  payload: string | undefined,
  timeoutMs: number,
): Promise<ProxyResponse> {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const req = httpRequest(
      {
        host: proxy.hostname,
        port: proxy.port ? Number(proxy.port) : 3128,
        path: targetUrl,
        method,
        timeout: timeoutMs,
        headers: {
          ...(payload !== undefined
            ? {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 256 * 1024) {
            req.destroy(new Error('title model response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error('title model request timed out')));
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function originOf(baseUrl: string): string | undefined {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      parsed.hostname = 'host.docker.internal';
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

function parseParameterSize(details: Record<string, unknown> | undefined): string | undefined {
  const value = details?.['parameter_size'];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function parseTags(body: string): InstalledModelInfo[] {
  const parsed = JSON.parse(body) as {
    models?: Array<{
      name?: unknown;
      model?: unknown;
      size?: unknown;
      digest?: unknown;
      capabilities?: unknown;
      details?: Record<string, unknown>;
    }>;
  };
  const models: InstalledModelInfo[] = [];
  for (const entry of parsed.models ?? []) {
    const name =
      typeof entry.name === 'string'
        ? entry.name
        : typeof entry.model === 'string'
          ? entry.model
          : '';
    if (!name) continue;
    const capabilities = Array.isArray(entry.capabilities)
      ? entry.capabilities.filter((v): v is string => typeof v === 'string')
      : [];
    models.push({
      name,
      ...(typeof entry.size === 'number' && entry.size > 0 ? { sizeBytes: entry.size } : {}),
      ...(parseParameterSize(entry.details)
        ? { parameterSize: parseParameterSize(entry.details) }
        : {}),
      ...(capabilities.length ? { completion: capabilities.includes('completion') } : {}),
      ...(typeof entry.digest === 'string' ? { digest: entry.digest } : {}),
    });
  }
  return models;
}

function parseWarm(body: string): Set<string> {
  const parsed = JSON.parse(body) as { models?: Array<{ name?: unknown; model?: unknown }> };
  const warm = new Set<string>();
  for (const entry of parsed.models ?? []) {
    if (typeof entry.name === 'string') warm.add(entry.name);
    else if (typeof entry.model === 'string') warm.add(entry.model);
  }
  return warm;
}

/** Best-effort Ollama metadata for one provider origin. Any
 *  failure (path not allowlisted, non-Ollama provider, slow
 *  server) degrades to catalog-only ranking; metadata never
 *  blocks a title. Cached for one minute. */
async function fetchInventory(
  proxy: string,
  origin: string | undefined,
): Promise<TitleSelectionInventory> {
  const fallback: TitleSelectionInventory = { installed: [], fromMetadata: false };
  if (!origin) return fallback;
  if (metadataCache && Date.now() - metadataCache.at < METADATA_CACHE_MS) {
    return metadataCache.inventory;
  }
  try {
    const tags = await requestViaProxy(
      proxy,
      `${origin}/api/tags`,
      'GET',
      undefined,
      METADATA_TIMEOUT_MS,
    );
    if (tags.statusCode !== 200) return fallback;
    const installed = parseTags(tags.body);
    if (installed.length === 0) return fallback;
    let warm: Set<string> | undefined;
    try {
      const ps = await requestViaProxy(
        proxy,
        `${origin}/api/ps`,
        'GET',
        undefined,
        METADATA_TIMEOUT_MS,
      );
      if (ps.statusCode === 200) warm = parseWarm(ps.body);
    } catch {
      // Residency is a ranking hint only.
    }
    const inventory: TitleSelectionInventory = {
      installed,
      ...(warm ? { warm } : {}),
      fromMetadata: true,
    };
    metadataCache = { at: Date.now(), inventory };
    return inventory;
  } catch {
    return fallback;
  }
}

function resolveExplicit(
  catalog: ReturnType<typeof loadProfileModelCatalog>,
  requested: string,
): ProfileModel | undefined {
  const exact = catalog.models.filter((m) => m.id === requested);
  if (exact.length === 1) return exact[0];
  const slash = requested.indexOf('/');
  if (slash <= 0) return undefined;
  return catalog.models.find(
    (m) => m.provider === requested.slice(0, slash) && m.id === requested.slice(slash + 1),
  );
}

async function callTitleModel(input: {
  proxy: string;
  entry: ProfileModel;
  excerpt: string;
  timeoutMs?: number;
}): Promise<string> {
  const response = await requestViaProxy(
    input.proxy,
    `${workerReachableEndpoint(input.entry.baseUrl!.replace(/\/+$/, ''))}/chat/completions`,
    'POST',
    JSON.stringify({
      model: input.entry.id,
      messages: [
        {
          role: 'system',
          content:
            'You write titles for chat sessions. Given a transcript excerpt, reply with ONLY a short title of at most 8 words, plain text, no quotes, no explanation.',
        },
        { role: 'user', content: `Transcript excerpt:\n${input.excerpt}\n\nTitle:` },
      ],
      stream: false,
      temperature: 0,
      // Reasoning-capable models spend tokens thinking before
      // emitting content (measured: 223 completion tokens for
      // the smallest local model); a tiny cap returns empty
      // content. 512 still bounds a one-line title call.
      max_tokens: 512,
    }),
    input.timeoutMs ?? TITLE_HTTP_TIMEOUT_MS,
  );
  if (response.statusCode !== 200) {
    throw new Error(`title model request failed (${response.statusCode})`);
  }
  const parsed = JSON.parse(response.body) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('title model returned no title');
  return validateTitle(content);
}

export interface GeneratedTitle {
  readonly title: string;
  /** Catalog id of the model that produced the title. */
  readonly model: string;
  readonly provider: string;
}

export async function generateSessionTitle(input: {
  agentDir: string;
  sessionDir: string;
  sessionId: string;
  /** Explicit owner override; omitted selects automatically. */
  model?: string;
  allowedEndpoints: readonly string[];
  proxyUrl?: string;
}): Promise<GeneratedTitle> {
  const catalog = loadProfileModelCatalog(input.agentDir, input.allowedEndpoints);
  if (!catalog.fromProfile) throw new Error('no profile model catalog available');
  const proxy = input.proxyUrl ?? process.env['HTTP_PROXY'] ?? 'http://pi-egress:3128';
  const excerpt = boundedSessionExcerpt(input.sessionDir, input.sessionId);

  let ranked: ReturnType<typeof rankTitleCandidates> = [];
  if (input.model) {
    const entry = resolveExplicit(catalog, input.model);
    if (!entry) throw new Error('title model is not in the local profile catalog');
    if (!entry.baseUrl) throw new Error('title model has no local endpoint');
    ranked = [{ model: entry, warm: false, score: 0 }];
  } else {
    // Metadata is an Ollama-only signal; other local providers
    // rank on catalog evidence alone.
    const first = catalog.models.find((m) => m.provider === 'ollama' && m.baseUrl);
    const inventory = first
      ? await fetchInventory(proxy, originOf(workerReachableEndpoint(first.baseUrl!)))
      : { installed: [], fromMetadata: false };
    ranked = rankTitleCandidates(catalog.models, inventory);
    if (ranked.length === 0) throw new Error('no available local model for title generation');
  }

  let lastError: unknown;
  const deadline = Date.now() + 62_000;
  let attempts = 0;
  for (const candidate of ranked.slice(0, MAX_ATTEMPTS)) {
    if (attempts >= 4 || Date.now() >= deadline) break;
    const entry = candidate.model;
    if (!entry.baseUrl) continue;
    // A timeout usually means a cold load or GPU contention
    // with the chat model; retry the same model once before
    // spending the budget on a larger candidate.
    const tries = 2;
    for (let attempt = 0; attempt < tries && attempts < 4 && Date.now() < deadline; attempt += 1) {
      attempts += 1;
      const started = Date.now();
      try {
        const title = await callTitleModel({
          proxy,
          entry,
          excerpt,
          timeoutMs: Math.min(TITLE_HTTP_TIMEOUT_MS, Math.max(5_000, deadline - Date.now())),
        });
        recordTitleObservation(
          entry,
          candidate.installedName,
          Date.now() - started,
          candidate.warm,
        );
        return { title, model: entry.id, provider: entry.provider };
      } catch (error) {
        lastError = error;
        if (!(error instanceof Error && /timed out/i.test(error.message))) break;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('title generation failed');
}
