import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

export interface NativeModelEntry {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly api?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly input?: readonly string[];
  readonly thinkingLevels?: readonly string[];
  readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
  readonly available?: boolean;
}

export interface NativeModelCatalogResponse {
  readonly models: readonly NativeModelEntry[];
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly defaultThinkingLevel?: string;
  readonly enabledModels?: readonly string[];
  readonly packages?: readonly string[];
}

export interface NativeResourceOptions {
  readonly allowedModels: readonly string[];
  readonly allowedEndpoints: readonly string[];
  /** Authoritative worker model catalog (P.1); preferred
   *  over the legacy allowedModels mirror. */
  readonly modelCatalogProvider?: () => Promise<NativeModelCatalogResponse>;
  /** Legacy ids-only worker query (09.1a3). */
  readonly modelProvider?: () => Promise<readonly string[]>;
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly defaultThinkingLevel?: string;
  readonly skills: readonly { name: string; description: string }[];
  /** Worker discovery rows (task 05.5); empty until wired. */
  readonly resourceProvider?: () => readonly Record<string, unknown>[];
  /** Authoritative worker inventory (09.1a3); preferred
   *  over the controller-side provider when wired. */
  readonly resourceProviderAsync?: () => Promise<readonly Record<string, unknown>[]>;
  /** Persist Pi enabledModels patterns in the worker (P.2c). */
  readonly setEnabledModelsProvider?: (patterns: string[]) => Promise<string[]>;
  readonly audit?: (entry: { op: string; detail: string }) => void;
}

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
/** Read-only discovery list for the session command surface.
 *  Effects run through POST /v1/native-sessions/:ref/command
 *  (worker Pi RPC); this route never claims an effect happened. */
export const SAFE_COMMANDS = ['clear_queue', 'abort', 'get_state', 'get_commands'] as const;

export function registerNativeResourceRoutes(
  app: FastifyInstance,
  options: NativeResourceOptions,
): void {
  async function resolveResources(): Promise<readonly Record<string, unknown>[]> {
    if (options.resourceProviderAsync) {
      try {
        return await options.resourceProviderAsync();
      } catch {
        // Worker unreachable: fall back to the controller provider.
      }
    }
    return options.resourceProvider?.() ?? [];
  }

  app.get('/v1/native-resources/inventory', async (_req, reply) => {
    return reply.send({ resources: await resolveResources() });
  });

  async function resolveCatalog(): Promise<NativeModelCatalogResponse> {
    if (options.modelCatalogProvider) {
      try {
        const catalog = await options.modelCatalogProvider();
        if (catalog.models.length > 0) return catalog;
      } catch {
        // Worker unreachable: fall back below.
      }
    }
    if (options.modelProvider) {
      try {
        const ids = await options.modelProvider();
        if (ids.length > 0) {
          return {
            models: ids.map((id) => ({
              id,
              provider: options.defaultProvider ?? '',
              available: true,
            })),
            ...(options.defaultProvider ? { defaultProvider: options.defaultProvider } : {}),
            ...(options.defaultModel ? { defaultModel: options.defaultModel } : {}),
            ...(options.defaultThinkingLevel
              ? { defaultThinkingLevel: options.defaultThinkingLevel }
              : {}),
          };
        }
      } catch {
        // fall through to the configured mirror
      }
    }
    return {
      models: options.allowedModels.map((id) => ({
        id,
        provider: options.defaultProvider ?? '',
        available: true,
      })),
      ...(options.defaultProvider ? { defaultProvider: options.defaultProvider } : {}),
      ...(options.defaultModel ? { defaultModel: options.defaultModel } : {}),
      ...(options.defaultThinkingLevel
        ? { defaultThinkingLevel: options.defaultThinkingLevel }
        : {}),
    };
  }

  app.get('/v1/native-resources/models', async (_req, reply) => {
    const catalog = await resolveCatalog();
    return reply.send({ ...catalog, thinkingLevels: THINKING_LEVELS });
  });

  app.get('/v1/native-resources/skills', async (_req, reply) => {
    // Prefer worker-discovered skills in native mode; the
    // controller-side scan only sees a local (legacy) profile.
    if (options.resourceProviderAsync) {
      try {
        const skills = (await resolveResources())
          .filter((r) => r['kind'] === 'skill')
          .map((r) => ({
            name: typeof r['name'] === 'string' ? r['name'] : '',
            description: typeof r['description'] === 'string' ? r['description'] : '',
          }));
        if (skills.length > 0) return reply.send({ skills });
      } catch {
        // Fall through to the controller scan.
      }
    }
    return reply.send({ skills: options.skills });
  });

  app.post('/v1/native-resources/enabled-models', async (req, reply) => {
    const parsed = z
      .object({ patterns: z.array(z.string().min(1).max(256)).max(200) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'patterns array is required' } });
    }
    if (!options.setEnabledModelsProvider) {
      return reply.code(503).send({
        error: { code: 'sessions_unavailable', message: 'enabled-models needs the worker' },
      });
    }
    try {
      const patterns = await options.setEnabledModelsProvider(parsed.data.patterns);
      options.audit?.({ op: 'set-enabled-models', detail: patterns.join(',') });
      return reply.send({ ok: true, patterns });
    } catch (error) {
      return reply.code(502).send({
        error: {
          code: 'enabled_models_failed',
          message: error instanceof Error ? error.message : 'settings write failed',
        },
      });
    }
  });

  app.get('/v1/native-resources/commands', async (_req, reply) => {
    return reply.send({ commands: SAFE_COMMANDS });
  });

  app.post('/v1/native-resources/model', async (req, reply) => {
    const parsed = z.object({ model: z.string().min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'model is required' } });
    }
    const catalog = await resolveCatalog();
    const known = catalog.models.some(
      (m) => m.id === parsed.data.model || `${m.provider}/${m.id}` === parsed.data.model,
    );
    if (!known) {
      return reply.code(403).send({
        error: { code: 'model_denied', message: 'model is not in the local profile catalog' },
      });
    }
    options.audit?.({ op: 'select-model', detail: parsed.data.model });
    return reply.send({ ok: true, model: parsed.data.model });
  });
}
