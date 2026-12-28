import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { ProfileOwnership, type OwnershipFence } from '../../sessions/profile-ownership.js';
import { enqueueCommand } from '../../bridge/commands.js';

const acquireSchema = z.object({
  owner: z.enum(['browser', 'cli']),
  nonce: z.string().min(8).max(128),
});

/**
 * Profile ownership routes (task 04.8). Live access is
 * disabled: acquire returns 503 unless
 * ARGUS_PROFILE_OWNERSHIP_ENABLED=true. The state endpoint
 * always reports the journal for the dashboard.
 */
export function registerPiProfileRoutes(
  app: FastifyInstance,
  options: {
    store: Store;
    fence: OwnershipFence;
    liveEnabled: boolean;
    journalFile?: string;
    /** Shared instance: beginRelease must gate the engine too. */
    ownership?: ProfileOwnership;
    shutdownTimeoutMs?: number;
  },
): void {
  const ownership =
    options.ownership ?? new ProfileOwnership(options.store, options.fence, options.journalFile);

  app.get('/v1/pi-profile', () => ownership.state());

  app.post('/v1/pi-profile/acquire', (req, reply) => {
    if (!options.liveEnabled) {
      return reply.code(503).send({
        error: { code: 'profile_ownership_disabled', message: 'live profile access is disabled' },
      });
    }
    const parsed = acquireSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_body', message: 'owner and nonce are required' } });
    }
    try {
      return ownership.acquire(parsed.data.owner, parsed.data.nonce);
    } catch (error) {
      return reply.code(409).send({
        error: {
          code: 'ownership_denied',
          message: error instanceof Error ? error.message : 'denied',
        },
      });
    }
  });

  app.post('/v1/pi-profile/release', async (req, reply) => {
    void req;
    const current = ownership.state();
    if (current.state === 'released') return { ok: true, state: current };
    // Deny new work immediately, then drain the worker: the
    // fence is released only after a verified shutdown
    // acknowledgment (04.9e2). Timeout/crash -> uncertain.
    ownership.beginRelease();
    try {
      if (options.liveEnabled && current.state === 'browser') {
        const commandId = randomUUID();
        enqueueCommand(options.store, {
          id: commandId,
          runId: `run-shutdown-${commandId}`,
          op: 'shutdown',
          payloadJson: JSON.stringify({
            protocolVersion: 1,
            kind: 'request',
            id: commandId,
            epoch: current.epoch,
            op: 'shutdown',
          }),
          epoch: current.epoch,
          ttlMs: 180_000,
        });
        const deadline = Date.now() + (options.shutdownTimeoutMs ?? 180_000);
        let status: string | undefined;
        while (Date.now() < deadline) {
          status = options.store.getBridgeCommand(commandId)?.status;
          if (status === 'done') break;
          if (status === 'expired' || status === 'rejected' || status === 'failed') break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (status !== 'done') {
          ownership.abortRelease();
          ownership.markUncertain('worker shutdown not acknowledged');
          return reply.code(409).send({
            error: {
              code: 'ownership_denied',
              message: 'worker shutdown not acknowledged; ownership marked uncertain',
            },
          });
        }
      }
      ownership.release();
      ownership.abortRelease();
      return { ok: true, state: ownership.state() };
    } catch (error) {
      ownership.abortRelease();
      return reply.code(409).send({
        error: {
          code: 'ownership_denied',
          message: error instanceof Error ? error.message : 'denied',
        },
      });
    }
  });
}
