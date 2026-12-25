import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Infrastructure operations routes (task 07.5).
 * Diagnostics are read-only; maintenance requires an
 * exact target/action approval enforced in the service.
 */
export interface OpsOptions {
  readonly diagnostics: () => {
    httpProbe(url: string): Promise<{ ok: boolean; status: number | null; ms: number }>;
    logTail(name: string): { name: string; lines: readonly string[] };
  };
  readonly maintenance: () => {
    perform(target: string, action: string): { ok: boolean; reason?: string };
  };
}

export function registerOpsRoutes(app: FastifyInstance, options: OpsOptions): void {
  app.post('/v1/ops/probe', async (req, reply) => {
    const parsed = z.object({ url: z.string().url() }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'url is required' } });
    }
    return reply.send(await options.diagnostics().httpProbe(parsed.data.url));
  });

  app.get('/v1/ops/logs/:name', async (req, reply) => {
    try {
      return reply.send(options.diagnostics().logTail((req.params as { name: string }).name));
    } catch (error) {
      return reply.code(400).send({
        error: {
          code: 'invalid_log',
          message: error instanceof Error ? error.message : 'invalid log',
        },
      });
    }
  });

  app.post('/v1/ops/maintenance', async (req, reply) => {
    const parsed = z
      .object({ target: z.string().min(1), action: z.string().min(1) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'target and action are required' } });
    }
    const result = options.maintenance().perform(parsed.data.target, parsed.data.action);
    if (!result.ok) {
      return reply
        .code(403)
        .send({ error: { code: 'maintenance_denied', message: result.reason ?? 'denied' } });
    }
    return reply.code(202).send({ ok: true });
  });
}
