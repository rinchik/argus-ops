import { lookup } from 'node:dns/promises';
import { connect as netConnect } from 'node:net';
import { request as httpRequest, createServer, type Server } from 'node:http';
import type { EgressPolicy } from './policy.js';

/**
 * Scoped egress gateway (task 04.4, X3; CONNECT in 04.9e3).
 * A forward proxy for absolute-URI HTTP requests only, enforcing:
 * host allowlist, private-IP DNS resolution, method allowlist,
 * Ollama path contracts (no model management), allowlisted model
 * names, no cross-allowlist redirects. CONNECT is allowed only
 * for exact host:port pairs in allowedConnectHosts (the pinned
 * Pi client tunnels model traffic this way); there is no
 * generic proxy and no credential forwarding.
 */
export interface GatewayConfig {
  readonly policy: EgressPolicy;
  readonly allowedModels: readonly string[];
  readonly allowedPaths: readonly string[];
  /** Exact `host:port` authorities permitted for CONNECT. */
  readonly allowedConnectHosts?: readonly string[];
}

const ALLOWED_METHODS = new Set(['GET', 'POST']);
const MAX_BODY_BYTES = 1_000_000;

function isPrivateIp(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:')
  );
}

function sendError(
  res: {
    writeHead: (status: number, headers?: Record<string, string>) => void;
    end: (body?: string) => void;
  },
  status: number,
  message: string,
): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: message }));
}

export function createGateway(config: GatewayConfig): Server {
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === 'CONNECT') {
        sendError(res, 405, 'CONNECT is denied');
        return;
      }
      if (!req.method || !ALLOWED_METHODS.has(req.method)) {
        sendError(res, 405, 'method is denied');
        return;
      }
      let target: URL;
      try {
        target = new URL(req.url ?? '');
      } catch {
        sendError(res, 400, 'absolute-form request target required');
        return;
      }
      if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        sendError(res, 400, 'only http/https targets are allowed');
        return;
      }
      if (!config.policy.isAllowed(target.toString())) {
        sendError(res, 403, 'host is not in the egress allowlist');
        return;
      }
      if (!config.allowedPaths.includes(target.pathname)) {
        sendError(res, 403, 'path is not in the service contract');
        return;
      }
      let address: string;
      try {
        ({ address } = await lookup(target.hostname));
      } catch {
        sendError(res, 502, 'DNS resolution failed');
        return;
      }
      if (!isPrivateIp(address)) {
        sendError(res, 403, 'resolved address is not private');
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        total += (chunk as Buffer).length;
        if (total > MAX_BODY_BYTES) {
          sendError(res, 413, 'request body too large');
          return;
        }
        chunks.push(chunk as Buffer);
      }
      const body = Buffer.concat(chunks);
      if (body.length > 0 && config.allowedModels.length > 0) {
        try {
          const parsed = JSON.parse(body.toString('utf8')) as { model?: unknown };
          if (typeof parsed.model === 'string' && !config.allowedModels.includes(parsed.model)) {
            sendError(res, 403, 'model is not in the allowlist');
            return;
          }
        } catch {
          sendError(res, 400, 'request body must be valid JSON');
          return;
        }
      }

      const upstream = httpRequest(
        {
          hostname: target.hostname,
          port: target.port ? Number(target.port) : 80,
          path: target.pathname + target.search,
          method: req.method,
          headers: { 'content-length': body.length },
        },
        (upstreamRes) => {
          const location = upstreamRes.headers['location'];
          if (
            upstreamRes.statusCode &&
            upstreamRes.statusCode >= 300 &&
            upstreamRes.statusCode < 400 &&
            typeof location === 'string' &&
            !config.policy.isAllowed(location)
          ) {
            sendError(res, 403, 'redirect target is not in the egress allowlist');
            upstreamRes.resume();
            return;
          }
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) sendError(res, 502, 'upstream error');
        else res.destroy();
      });
      upstream.end(body);
    })();
  });
  server.on('connect', (req, socket, head) => {
    void (async () => {
      const authority = (req.url ?? '').toLowerCase();
      const allowed = (config.allowedConnectHosts ?? []).map((entry) => entry.toLowerCase());
      if (!allowed.includes(authority)) {
        socket.write(
          'HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"error":"CONNECT authority is not in the allowlist"}',
        );
        socket.end();
        return;
      }
      const separator = authority.lastIndexOf(':');
      const host = authority.slice(0, separator);
      const port = Number(authority.slice(separator + 1));
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.end();
        return;
      }
      let address: string;
      try {
        ({ address } = await lookup(host));
      } catch {
        socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        socket.end();
        return;
      }
      if (!isPrivateIp(address)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.end();
        return;
      }
      const upstream = netConnect({ host, port });
      upstream.once('error', () => {
        if (!socket.destroyed) {
          socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
          socket.end();
        }
      });
      upstream.once('connect', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
        socket.once('close', () => upstream.destroy());
        upstream.once('close', () => socket.destroy());
      });
    })();
  });
  return server;
}
