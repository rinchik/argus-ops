import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Manual terminal routes (task 06.3). Operator-only:
 * the worker lease enforces recent authentication, cwd
 * bounds, and expiry. Input is never model-originated.
 */
export interface NativeTerminalOptions {
  readonly provider: () => {
    open(id: string, cwd: string): void | Promise<void>;
    input(id: string, data: string): void | Promise<void>;
    resize(id: string, cols: number, rows: number): void | Promise<void>;
    close(id: string): boolean | Promise<boolean>;
    active(): readonly string[] | Promise<readonly string[]>;
    output(id: string, after?: number): unknown;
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
      await options.provider().open(id, parsed.data.cwd);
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
      await options.provider().input(id, parsed.data.data);
      return reply.send({ ok: true });
    } catch (error) {
      return reply
        .code(403)
        .send({ error: { code: 'terminal_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-terminals/:id/resize', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z
      .object({ cols: z.number().int().min(10).max(500), rows: z.number().int().min(3).max(200) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'cols and rows are required' } });
    }
    try {
      await options.provider().resize(id, parsed.data.cols, parsed.data.rows);
      return reply.send({ ok: true });
    } catch (error) {
      return reply
        .code(403)
        .send({ error: { code: 'terminal_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-terminals/:id/close', async (req, reply) => {
    const { id } = req.params as { id: string };
    return reply.send({ closed: await options.provider().close(id) });
  });

  app.get('/v1/native-terminals/:id/output', async (req, reply) => {
    const { id } = req.params as { id: string };
    const after = Number((req.query as { after?: string }).after ?? '0');
    try {
      return reply.send(await options.provider().output(id, Number.isFinite(after) ? after : 0));
    } catch (error) {
      return reply
        .code(403)
        .send({ error: { code: 'terminal_denied', message: messageOf(error) } });
    }
  });

  app.get('/v1/native-terminals', async (_req, reply) => {
    return reply.send({ active: await options.provider().active() });
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'terminal operation failed';
}
