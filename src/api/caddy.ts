import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

/** Serve the same Fastify routes and hooks over a second, Caddy-only socket.
 * Trust only the dedicated client certificate, never the system or bridge CA. */
export function createCaddyListener(api: FastifyInstance, dir: string) {
  return createServer(
    {
      cert: readFileSync(join(dir, 'server.crt')),
      key: readFileSync(join(dir, 'server.key')),
      ca: readFileSync(join(dir, 'client.crt')),
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
    },
    (req, res) => api.routing(req, res),
  );
}
