import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Manual terminal routes (task 06.3). Operator-only:
 * the worker lease enforces recent authentication, cwd
 * bounds, and expiry. Input is never model-originated.
 */
export interface NativeTerminalOptions {
  readonly provider: () => {
    open(id: string, cwd: string): void;
    input(id: string, data: string): void;
    close(id: string): boolean;
    active(): readonly string[];
  };
}

export function registerNativeTerminalRoutes(
  app: FastifyInstance,
  options: NativeTerminalOptions,
): void {
  app.post('/v1/native-terminals/:id/open', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.object({ cwd: z.string().min(1).max(500) }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'cwd is required' } });
    }
    try {
      options.provider().open(id, parsed.data.cwd);
      return reply.code(201).send({ ok: true });
    } catch (error) {
      return reply
        .code(403)
        .send({ error: { code: 'terminal_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-terminals/:id/input', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.object({ data: z.string().max(10_000) }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'invalid_body', message: 'data is required' } });
    }
    try {
      options.provider().input(id, parsed.data.data);
      return reply.send({ ok: true });
    } catch (error) {
      return reply
        .code(403)
        .send({ error: { code: 'terminal_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-terminals/:id/close', async (req, reply) => {
    const { id } = req.params as { id: string };
    return reply.send({ closed: options.provider().close(id) });
  });

  app.get('/v1/native-terminals', async (_req, reply) => {
    return reply.send({ active: options.provider().active() });
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'terminal operation failed';
}
