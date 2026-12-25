import { z } from 'zod';
import type { FastifyInstance } from 'fastify';

/** Structural copy of worker DialogRequest (05.7). */
export interface DialogRequest {
  readonly id: string;
  readonly kind: string;
  readonly epoch: number;
  readonly title: string;
  readonly options?: readonly string[];
}

export interface NativeDialogOptions {
  readonly provider: () => {
    pendingList(): readonly DialogRequest[];
    answer(id: string, epoch: number, answer: unknown): { ok: boolean; reason?: string };
    abortAll(reason?: string): number;
  };
}

export function registerNativeDialogRoutes(
  app: FastifyInstance,
  options: NativeDialogOptions,
): void {
  app.get('/v1/native-dialogs', async (_req, reply) => {
    return reply.send({ dialogs: options.provider().pendingList() });
  });

  app.post('/v1/native-dialogs/answer', async (req, reply) => {
    const parsed = z
      .object({
        dialogId: z.string().min(1).max(200),
        epoch: z.number().int(),
        answer: z.unknown(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'dialogId and epoch are required' } });
    }
    const result = options
      .provider()
      .answer(parsed.data.dialogId, parsed.data.epoch, parsed.data.answer);
    if (!result.ok) {
      return reply
        .code(403)
        .send({ error: { code: 'dialog_rejected', message: result.reason ?? 'rejected' } });
    }
    return reply.send({ ok: true });
  });

  app.post('/v1/native-dialogs/abort', async (_req, reply) => {
    return reply.send({ aborted: options.provider().abortAll('operator') });
  });
}
