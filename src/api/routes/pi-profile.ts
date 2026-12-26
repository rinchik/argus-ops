import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { ProfileOwnership, type OwnershipFence } from '../../sessions/profile-ownership.js';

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
  options: { store: Store; fence: OwnershipFence; liveEnabled: boolean; journalFile?: string },
): void {
  const ownership = new ProfileOwnership(options.store, options.fence, options.journalFile);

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

  app.post('/v1/pi-profile/release', (req, reply) => {
    void req;
    try {
      ownership.release();
      return { ok: true, state: ownership.state() };
    } catch (error) {
      return reply.code(409).send({
        error: {
          code: 'ownership_denied',
          message: error instanceof Error ? error.message : 'denied',
        },
      });
    }
  });
}
