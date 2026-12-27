import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/** Structural copy of worker MemoryRecord (kept local so the
 *  control plane never imports worker source). */
export interface MemoryRecord {
  readonly id: string;
  readonly text: string;
  readonly revision: number;
  readonly updatedAt: string;
}

/**
 * Native memory routes (task 05.6). The control plane never
 * reads the raw store itself; it delegates to the worker's
 * MemoryService through an injected provider. Updates are
 * named, audited operations; no DB/credential export exists.
 */
export type MemoryProvider = {
  list(): MemoryRecord[] | Promise<MemoryRecord[]>;
  search(query: string): MemoryRecord[] | Promise<MemoryRecord[]>;
  recall(id: string): MemoryRecord | null | Promise<MemoryRecord | null>;
  update(id: string, text: string): MemoryRecord | Promise<MemoryRecord>;
};

export interface NativeMemoryOptions {
  readonly provider: () => MemoryProvider | Promise<MemoryProvider>;
  readonly audit?: (entry: { op: string; detail: string }) => void;
}

export function registerNativeMemoryRoutes(
  app: FastifyInstance,
  options: NativeMemoryOptions,
): void {
  app.get('/v1/native-memory', async (req, reply) => {
    const query = req.query as { q?: string };
    const provider = await options.provider();
    if (query.q) return reply.send({ records: await provider.search(query.q) });
    return reply.send({ records: await provider.list() });
  });

  app.get('/v1/native-memory/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const record = await (await options.provider()).recall(id);
    if (!record) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'memory record not found' } });
    }
    return reply.send({ record });
  });

  app.post('/v1/native-memory/update', async (req, reply) => {
    const parsed = z
      .object({ id: z.string().min(1).max(200), text: z.string().min(1).max(4000) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'id and text are required' } });
    }
    const record = await (await options.provider()).update(parsed.data.id, parsed.data.text);
    options.audit?.({ op: 'memory-update', detail: parsed.data.id });
    return reply.code(202).send({ record });
  });
}
