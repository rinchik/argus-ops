import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Owner native actions (task 06.5). Named, audited
 * operations only — no arbitrary installer or shell.
 * Package actions require a pinned version and a reviewed
 * source flag; cloud providers are denied outright.
 */
export interface NativeActionsOptions {
  readonly allowedModels: readonly string[];
  readonly approve: (action: string, detail: string) => boolean;
  readonly audit?: (entry: { action: string; detail: string }) => void;
  readonly apply?: (action: string, detail: string) => void;
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set-default-model'), model: z.string().min(1) }),
  z.object({ action: z.literal('toggle-resource'), name: z.string().min(1), enabled: z.boolean() }),
  z.object({ action: z.literal('reload-resources') }),
  z.object({
    action: z.literal('package-install'),
    name: z.string().min(1),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    reviewed: z.literal(true),
  }),
  z.object({ action: z.literal('package-remove'), name: z.string().min(1) }),
]);

export function registerNativeActionRoutes(
  app: FastifyInstance,
  options: NativeActionsOptions,
): void {
  app.post('/v1/native-actions', async (req, reply) => {
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_action', message: 'unknown or malformed action' } });
    }
    const input = parsed.data;
    if (input.action === 'set-default-model' && !options.allowedModels.includes(input.model)) {
      return reply
        .code(403)
        .send({ error: { code: 'model_denied', message: 'model is not in the local allowlist' } });
    }
    const detail =
      input.action === 'set-default-model'
        ? input.model
        : input.action === 'toggle-resource'
          ? `${input.name}:${input.enabled ? 'on' : 'off'}`
          : input.action === 'package-install'
            ? `${input.name}@${input.version}`
            : input.action === 'package-remove'
              ? input.name
              : 'all';
    if (!options.approve(input.action, detail)) {
      return reply
        .code(403)
        .send({ error: { code: 'approval_required', message: 'action requires approval' } });
    }
    options.audit?.({ action: input.action, detail });
    options.apply?.(input.action, detail);
    return reply.code(202).send({ accepted: true, action: input.action });
  });
}
