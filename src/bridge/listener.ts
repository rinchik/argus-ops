import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from '../logging/logger.js';
import type { Store } from '../db/store.js';
import { parseRequest } from '../../shared/runner-protocol/dist/index.js';
import { ackCommand, claimCommand, completeCommand, payloadDigest } from './commands.js';
import { appendEvent } from './events.js';
import { redactText } from '../logging/redact.js';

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
          // Registration must match the current fence epoch so a
          // reacquire bumps the relay epoch instead of pinning it
          // to the enrollment-time value (04.9e7b).
          if (request.epoch !== store.getProfileOwnership().epoch) {
            sendJson(res, 409, { error: { code: 'epoch_mismatch', message: 'stale epoch' } });
            return;
          }
          store.recordBridgeHeartbeat(identity.worker_id ?? request.workerId, request.epoch);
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
      if (req.method === 'POST' && path === '/bridge/epoch') {
        sendJson(res, 200, { epoch: store.getProfileOwnership().epoch });
        return;
      }
      const dispatchRoutes = new Set([
        '/bridge/commands/claim',
        '/bridge/commands/ack',
        '/bridge/commands/complete',
        '/bridge/commands/reject',
        '/bridge/commands/active',
        '/bridge/events',
      ]);
      if (req.method === 'POST' && dispatchRoutes.has(path)) {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          let body: Record<string, unknown>;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          } catch {
            sendJson(res, 400, { error: { code: 'invalid_json', message: 'invalid JSON' } });
            return;
          }
          if (
            typeof body['workerId'] === 'string' &&
            identity.worker_id &&
            body['workerId'] !== identity.worker_id
          ) {
            sendJson(res, 403, {
              error: {
                code: 'identity_mismatch',
                message: 'worker id does not match enrolled identity',
              },
            });
            return;
          }
          // Dispatch must match the current fence epoch, not the
          // enrollment-time epoch, so reacquire works (04.9e7b).
          if (
            typeof body['epoch'] === 'number' &&
            body['epoch'] !== store.getProfileOwnership().epoch
          ) {
            sendJson(res, 409, { error: { code: 'epoch_mismatch', message: 'stale epoch' } });
            return;
          }
          const workerId =
            typeof body['workerId'] === 'string'
              ? body['workerId']
              : (identity.worker_id ?? 'worker-1');
          if (path === '/bridge/commands/active') {
            sendJson(res, 200, { runIds: store.activeBridgeRunIds() });
            return;
          }
          if (path === '/bridge/commands/claim') {
            const command = claimCommand(store, workerId);
            sendJson(res, 200, { command });
            return;
          }
          if (path === '/bridge/commands/ack') {
            const ok =
              typeof body['commandId'] === 'string' &&
              ackCommand(store, body['commandId'], workerId);
            sendJson(
              res,
              ok ? 200 : 409,
              ok
                ? { ok: true }
                : { error: { code: 'ack_failed', message: 'command cannot be acked' } },
            );
            return;
          }
          if (path === '/bridge/commands/complete') {
            const digest =
              typeof body['responseDigest'] === 'string'
                ? body['responseDigest']
                : payloadDigest(
                    typeof body['responseBody'] === 'string' ? body['responseBody'] : '',
                  );
            const ok =
              typeof body['commandId'] === 'string' &&
              completeCommand(
                store,
                body['commandId'],
                workerId,
                digest,
                typeof body['responseBody'] === 'string' ? body['responseBody'] : undefined,
              );
            sendJson(
              res,
              ok ? 200 : 409,
              ok
                ? { ok: true }
                : { error: { code: 'complete_failed', message: 'command cannot be completed' } },
            );
            return;
          }
          if (path === '/bridge/commands/reject') {
            const ok =
              typeof body['commandId'] === 'string' &&
              store.rejectBridgeCommand(
                body['commandId'],
                workerId,
                typeof body['reason'] === 'string' ? redactText(body['reason']) : undefined,
              );
            sendJson(
              res,
              ok ? 200 : 409,
              ok
                ? { ok: true }
                : { error: { code: 'reject_failed', message: 'command cannot be rejected' } },
            );
            return;
          }
          // /bridge/events
          if (
            typeof body['runId'] !== 'string' ||
            typeof body['cursor'] !== 'number' ||
            typeof body['type'] !== 'string' ||
            typeof body['payloadJson'] !== 'string'
          ) {
            sendJson(res, 400, {
              error: { code: 'invalid_event', message: 'event fields are required' },
            });
            return;
          }
          const result = appendEvent(store, {
            runId: body['runId'],
            cursor: body['cursor'],
            type: body['type'],
            payloadJson: body['payloadJson'],
            epoch: typeof body['epoch'] === 'number' ? body['epoch'] : identity.epoch,
            transient: body['transient'] === true,
          });
          sendJson(res, result === 'conflict' ? 409 : 200, { result });
        });
        return;
      }
      sendJson(res, 404, { error: { code: 'not_found', message: 'no bridge route' } });
    },
  );
}
