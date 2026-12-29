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
    readBytes(
      handle: string,
    ):
      | { handle: string; bytes: Buffer; sizeBytes: number }
      | Promise<{ handle: string; bytes: Buffer; sizeBytes: number }>;
    writeBytes(
      handle: string,
      bytes: Buffer,
      opts?: { overwrite?: boolean },
    ): void | Promise<void>;
    create(
      parentHandle: string,
      name: string,
      bytes: Buffer,
      opts?: { overwrite?: boolean },
    ): { handle: string; name: string } | Promise<{ handle: string; name: string }>;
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

  // Byte-exact download: returns raw bytes with a safe
  // content type derived from the stored file name, never
  // a text round-trip (P.3d).
  app.get('/v1/native-files/:handle/download', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    try {
      const result = await options.provider().readBytes(handle);
      const name = decodeURIComponent(handle.split('.')[0] ?? '').slice(0, 256);
      reply.header('content-type', mimeForDownload(name));
      reply.header('content-length', String(result.sizeBytes));
      reply.header('x-content-type-options', 'nosniff');
      return reply.send(result.bytes);
    } catch (error) {
      return reply.code(403).send({ error: { code: 'file_denied', message: messageOf(error) } });
    }
  });

  // Create a new file under an existing directory handle from
  // base64 bytes (P.3d). 409 when the name exists and
  // overwrite is not set.
  app.post('/v1/native-files/:handle/upload', async (req, reply) => {
    const { handle } = req.params as { handle: string };
    const parsed = z
      .object({
        name: z.string().min(1).max(256),
        data: z.string().max(1_400_000),
        overwrite: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'name and base64 data are required' } });
    }
    try {
      const created = await options.provider().create(
        handle,
        parsed.data.name,
        Buffer.from(parsed.data.data, 'base64'),
        { overwrite: parsed.data.overwrite },
      );
      return reply.send({ ok: true, ...created });
    } catch (error) {
      const message = messageOf(error);
      if (message.includes('already exists')) {
        return reply.code(409).send({ error: { code: 'file_exists', message } });
      }
      return reply.code(403).send({ error: { code: 'file_denied', message } });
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

function mimeForDownload(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'pdf':
      return 'application/pdf';
    case 'svg':
      return 'image/svg+xml';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'file operation denied';
}
