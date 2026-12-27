import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

export interface NativeResourceOptions {
  readonly allowedModels: readonly string[];
  readonly allowedEndpoints: readonly string[];
  /** Authoritative worker model query (09.1a3); falls back
   *  to `allowedModels` when the worker is unreachable. */
  readonly modelProvider?: () => Promise<readonly string[]>;
  readonly skills: readonly { name: string; description: string }[];
  /** Worker discovery rows (task 05.5); empty until wired. */
  readonly resourceProvider?: () => readonly Record<string, unknown>[];
  /** Authoritative worker inventory (09.1a3); preferred
   *  over the controller-side provider when wired. */
  readonly resourceProviderAsync?: () => Promise<readonly Record<string, unknown>[]>;
  readonly audit?: (entry: { op: string; detail: string }) => void;
}

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export const SAFE_COMMANDS = ['clear_queue', 'abort', 'get_state', 'get_commands'] as const;
export const NAMED_OPERATIONS = ['compact', 'steer', 'follow-up', 'command', 'skill'] as const;

const operationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('compact'), nativeSessionRef: z.string().min(1) }),
  z.object({
    op: z.literal('steer'),
    nativeSessionRef: z.string().min(1),
    prompt: z.string().min(1),
  }),
  z.object({
    op: z.literal('follow-up'),
    nativeSessionRef: z.string().min(1),
    prompt: z.string().min(1),
  }),
  z.object({
    op: z.literal('command'),
    nativeSessionRef: z.string().min(1),
    command: z.enum(SAFE_COMMANDS),
  }),
  z.object({
    op: z.literal('skill'),
    nativeSessionRef: z.string().min(1),
    skill: z.string().min(1),
  }),
]);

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

  async function resolveModels(): Promise<readonly string[]> {
    if (options.modelProvider) {
      try {
        const fromWorker = await options.modelProvider();
        if (fromWorker.length > 0) return fromWorker;
      } catch {
        // Worker unreachable: fall back to the configured mirror.
      }
    }
    return options.allowedModels;
  }

  app.get('/v1/native-resources/models', async (_req, reply) => {
    const models = await resolveModels();
    return reply.send({
      models: models.map((id) => ({ id, provider: 'local', available: true })),
      thinkingLevels: THINKING_LEVELS,
    });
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
    const models = await resolveModels();
    if (!models.includes(parsed.data.model)) {
      return reply
        .code(403)
        .send({ error: { code: 'model_denied', message: 'model is not in the local allowlist' } });
    }
    options.audit?.({ op: 'select-model', detail: parsed.data.model });
    return reply.send({ ok: true, model: parsed.data.model });
  });

  app.post('/v1/native-resources/operations', async (req, reply) => {
    const parsed = operationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_operation', message: 'unknown or malformed operation' } });
    }
    const input = parsed.data;
    if (input.op === 'command' && !SAFE_COMMANDS.includes(input.command)) {
      return reply
        .code(403)
        .send({ error: { code: 'command_denied', message: 'command is not allowlisted' } });
    }
    if (input.op === 'skill' && !options.skills.some((s) => s.name === input.skill)) {
      return reply
        .code(403)
        .send({ error: { code: 'skill_denied', message: 'skill is not loaded' } });
    }
    options.audit?.({ op: input.op, detail: input.nativeSessionRef });
    return reply.code(202).send({ accepted: true, op: input.op });
  });
}
