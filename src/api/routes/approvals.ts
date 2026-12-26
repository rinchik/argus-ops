import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { enqueueCommand } from '../../bridge/commands.js';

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
    // An approved run-scoped approval becomes a one-use worker
    // grant bound to the exact tool+args (04.9e4). Details must
    // be JSON {tool, args}; anything else grants nothing.
    if (parsed.data.decision === 'approved') {
      const row = options.store.getApproval(id);
      if (row?.run_id && row.epoch !== null && row.details) {
        try {
          const parsedDetails = JSON.parse(row.details) as { tool?: unknown; args?: unknown };
          if (typeof parsedDetails.tool === 'string') {
            const commandId = randomUUID();
            enqueueCommand(options.store, {
              id: commandId,
              runId: row.run_id,
              op: 'grant',
              payloadJson: JSON.stringify({
                protocolVersion: 1,
                kind: 'request',
                id: commandId,
                epoch: row.epoch,
                op: 'grant',
                runId: row.run_id,
                tool: parsedDetails.tool,
                args: parsedDetails.args ?? {},
                expiresAt: Date.now() + 120_000,
              }),
              epoch: row.epoch,
              ttlMs: 120_000,
            });
          }
        } catch {
          // Malformed details: decision stands, no grant issued.
        }
      }
    }
    return { ok: true, id, decision: parsed.data.decision };
  });
}
