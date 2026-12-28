import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/**
 * Native files routes (task 06.1). Clients see only
 * opaque handles; the worker FileService enforces roots,
 * protected paths, and approvals. No host paths are ever
 * returned in DTOs.
 */
export interface NativeFilesOptions {
  readonly provider: () => {
    rootHandles():
      | readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
      | Promise<
          readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
        >;
    list(
      handle: string,
    ):
      | readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
      | Promise<
          readonly { name: string; handle: string; kind: string; sizeBytes: number | null }[]
        >;
    read(
      handle: string,
    ):
      | { handle: string; content: string; sizeBytes: number }
      | Promise<{ handle: string; content: string; sizeBytes: number }>;
    write(handle: string, content: string): void | Promise<void>;
    move(fromHandle: string, toHandle: string): void | Promise<void>;
    remove(handle: string): void | Promise<void>;
  };
}

export function registerNativeFileRoutes(app: FastifyInstance, options: NativeFilesOptions): void {
  app.get('/v1/native-files/roots', async (_req, reply) => {
    return reply.send({ roots: await options.provider().rootHandles() });
  });

  app.get('/v1/native-files/:handle', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    try {
      const entries = await options.provider().list(handle);
      return reply.send({ entries });
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });

  app.get('/v1/native-files/:handle/read', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    try {
      return reply.send(await options.provider().read(handle));
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-files/:handle/write', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    const parsed = z.object({ content: z.string().max(1_000_000) }).safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'content is required' } });
    }
    try {
      await options.provider().write(handle, parsed.data.content);
      return reply.send({ ok: true });
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });

  app.post('/v1/native-files/:handle/move', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    const parsed = z.object({ toHandle: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'toHandle is required' } });
    }
    try {
      await options.provider().move(handle, parsed.data.toHandle);
      return reply.send({ ok: true });
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });

  app.delete('/v1/native-files/:handle', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    try {
      await options.provider().remove(handle);
      return reply.send({ ok: true });
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'file operation denied';
}
