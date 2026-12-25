import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';

const decideSchema = z.object({
  decision: z.enum(['approved', 'denied']),
  decidedBy: z.string().min(1).max(100).optional(),
});

/**
 * Approval decision routes (task 04.5). Mounted inside the
 * API server so the existing v2 session/CSRF guard and the
 * legacy token/loopback guard apply unchanged.
 */
export function registerApprovalRoutes(app: FastifyInstance, options: { store: Store }): void {
  app.post('/v1/approvals/:id/decide', (req, reply) => {
    const parsed = decideSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'decision must be approved or denied' } });
    }
    const id = (req.params as { id: string }).id;
    const changed = options.store.decideApproval(
      id,
      parsed.data.decision,
      parsed.data.decidedBy ?? 'owner',
    );
    if (!changed) {
      return reply
        .code(404)
        .send({ error: { code: 'not_pending', message: 'approval is not pending' } });
    }
    return { ok: true, id, decision: parsed.data.decision };
  });
}
