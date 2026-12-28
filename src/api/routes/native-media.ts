import type { FastifyInstance } from 'fastify';

/**
 * Native media routes (task 06.2). Downloads are always
 * served as attachments with nosniff so stored content
 * cannot execute in the browser origin. Uploads arrive as
 * raw bytes, never base64 JSON.
 */
export interface NativeMediaOptions {
  readonly provider: () => {
    stage(
      taskId: string,
      data: Buffer,
    ):
      | { id: string; taskId: string; mimeType: string; sizeBytes: number; sha256: string }
      | Promise<{
          id: string;
          taskId: string;
          mimeType: string;
          sizeBytes: number;
          sha256: string;
        }>;
    read(
      taskId: string,
      id: string,
    ): { mimeType: string; data: Buffer } | Promise<{ mimeType: string; data: Buffer }>;
  };
}

export function registerNativeMediaRoutes(app: FastifyInstance, options: NativeMediaOptions): void {
  app.post('/v1/native-media/:taskId', async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    let data: Buffer;
    if (Buffer.isBuffer(req.body)) {
      data = req.body;
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of req.raw as AsyncIterable<Buffer>) chunks.push(chunk);
      data = Buffer.concat(chunks);
    }
    try {
      const staged = await options.provider().stage(taskId, data);
      return reply.code(201).send(staged);
    } catch (error) {
      return reply.code(400).send({ error: { code: 'media_rejected', message: messageOf(error) } });
    }
  });

  app.get('/v1/native-media/:taskId/:id', async (req, reply) => {
    const { taskId, id } = req.params as { taskId: string; id: string };
    try {
      const { mimeType, data } = await options.provider().read(taskId, id);
      void reply.header('Content-Type', mimeType);
      void reply.header('X-Content-Type-Options', 'nosniff');
      void reply.header('Content-Disposition', `attachment; filename="${id}"`);
      return reply.send(data);
    } catch (error) {
      return reply.code(404).send({ error: { code: 'not_found', message: messageOf(error) } });
    }
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'media operation failed';
}
