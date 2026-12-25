import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from '../logging/logger.js';
import type { Store } from '../db/store.js';
import { parseRequest } from '../../shared/runner-protocol/dist/index.js';

export interface BridgeConfig {
  readonly enabled: boolean;
  readonly port: number;
  readonly certFile: string;
  readonly keyFile: string;
  readonly caFile?: string;
}

function peerFingerprint(req: IncomingMessage): string | null {
  const socket = req.socket as {
    getPeerCertificate?: () => { raw?: Buffer; fingerprint256?: string } | undefined;
  };
  const cert = socket.getPeerCertificate?.();
  if (!cert?.raw) return null;
  // fingerprint256 is colon-separated uppercase; normalize to plain hex.
  if (typeof cert.fingerprint256 === 'string') {
    return cert.fingerprint256.replace(/:/g, '').toLowerCase();
  }
  return createHash('sha256').update(cert.raw).digest('hex');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/**
 * Internal bridge listener (task 03.3). Listens only on the
 * bridge network (Compose 8091, never published). Clients must
 * present a certificate whose SHA-256 fingerprint is enrolled
 * with the `bridge-client` role and an unrevoked state; the
 * execution channel has its own role and is rejected here.
 */
export function createBridgeListener(store: Store, config: BridgeConfig, logger: Logger): Server {
  return createServer(
    {
      key: readFileSync(config.keyFile),
      cert: readFileSync(config.certFile),
      ...(config.caFile ? { ca: readFileSync(config.caFile) } : {}),
      requestCert: true,
      rejectUnauthorized: false,
    },
    (req, res) => {
      const fingerprint = peerFingerprint(req);
      const identity = fingerprint ? store.getBridgeIdentity(fingerprint) : null;
      if (!identity || identity.revoked_at) {
        logger.warn(
          { fingerprint: fingerprint ? '[present]' : '[absent]' },
          'bridge: unknown or revoked peer',
        );
        sendJson(res, 401, {
          error: { code: 'unauthorized', message: 'bridge identity not enrolled' },
        });
        return;
      }
      if (identity.role !== 'bridge-client') {
        sendJson(res, 403, {
          error: { code: 'forbidden_role', message: 'identity is not a bridge client' },
        });
        return;
      }
      const path = req.url?.split('?')[0] ?? req.url ?? '';
      if (req.method === 'GET' && path === '/bridge/status') {
        const identities = store.listBridgeIdentities();
        sendJson(res, 200, {
          enabled: true,
          identities: {
            total: identities.length,
            active: identities.filter((row) => !row.revoked_at).length,
          },
        });
        return;
      }
      if (req.method === 'POST' && path === '/bridge/register') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          let request;
          try {
            request = parseRequest(Buffer.concat(chunks).toString('utf8'));
          } catch {
            sendJson(res, 400, {
              error: { code: 'invalid_envelope', message: 'invalid protocol envelope' },
            });
            return;
          }
          if (request.op !== 'register') {
            sendJson(res, 400, {
              error: { code: 'invalid_op', message: 'only register is handled here' },
            });
            return;
          }
          if (request.epoch !== identity.epoch) {
            sendJson(res, 409, { error: { code: 'epoch_mismatch', message: 'stale epoch' } });
            return;
          }
          sendJson(res, 200, {
            protocolVersion: 1,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'register',
            accepted: true,
            workerId: identity.worker_id ?? request.workerId,
          });
        });
        return;
      }
      sendJson(res, 404, { error: { code: 'not_found', message: 'no bridge route' } });
    },
  );
}
