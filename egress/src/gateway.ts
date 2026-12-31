import { lookup } from 'node:dns/promises';
import { connect as netConnect } from 'node:net';
import type { Duplex } from 'node:stream';
import { request as httpRequest, createServer, type Server } from 'node:http';
import type { EgressPolicy } from './policy.js';

/**
 * Scoped egress gateway (task 04.4, X3; CONNECT in 04.9e3;
 * application-protocol inspection in 04.9e7a). A forward proxy
 * for absolute-URI HTTP requests only, enforcing: host
 * allowlist, private-IP DNS resolution, method allowlist,
 * Ollama path contracts (no model management), allowlisted
 * model names, no cross-allowlist redirects. CONNECT is
 * allowed only for exact host:port pairs in
 * allowedConnectHosts, and the tunneled HTTP request is
 * inspected (destination, method, path, model) before it is
 * forwarded to the pinned resolved IP — never a byte-
 * transparent tunnel. There is no generic proxy and no
 * credential forwarding.
 */
export interface GatewayConfig {
  readonly policy: EgressPolicy;
  readonly allowedModels: readonly string[];
  readonly allowedPaths: readonly string[];
  /** Exact `host:port` authorities permitted for CONNECT. */
  readonly allowedConnectHosts?: readonly string[];
  /** Exact `host:port` authorities permitted for a raw TCP
   *  CONNECT tunnel (declared SSH targets only, 09.1a4).
   *  An authority in both this list and allowedConnectHosts
   *  is a configuration conflict: CONNECT is rejected
   *  immediately (409) rather than silently routed to the
   *  HTTP-inspected branch, where an SSH greeting would
   *  hang waiting for an HTTP request. */
  readonly allowedSshHosts?: readonly string[];
  /** Exact `host:port` authorities for local services
   *  (e.g. the Pi-hole REST API). These are TLS endpoints:
   *  the gateway pins the destination to a private IP and
   *  raw-splices the CONNECT tunnel, exactly as for SSH
   *  targets. Plaintext path inspection is impossible
   *  without terminating TLS, so the tool gate — not the
   *  gateway — restricts which reviewed read-only skill
   *  commands may run against them. */
  readonly allowedServiceHosts?: readonly string[];
  /** Exact ports permitted on the absolute-URI path. */
  readonly allowedPorts?: readonly number[];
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

interface TunneledRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: Record<string, string>;
  readonly body: Buffer;
}

/**
 * Buffer-backed reader for HTTP requests arriving over an
 * established CONNECT tunnel. Handles content-length and
 * chunked bodies; returns null on EOF/parse failure.
 */
function createTunnelReader(socket: Duplex, initial: Buffer) {
  let buffer = initial;
  let ended = false;
  // A client aborting mid-tunnel must end the reader, not
  // crash the gateway with an unhandled socket error.
  socket.on('error', () => {
    ended = true;
  });
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
  });
  socket.once('close', () => {
    ended = true;
  });
  async function waitFor(predicate: () => boolean): Promise<boolean> {
    while (!predicate()) {
      if (ended) return false;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return true;
  }
  async function readRequest(): Promise<TunneledRequest | null> {
    if (!(await waitFor(() => buffer.includes('\r\n\r\n') || ended))) return null;
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd === -1) return null;
    const headerText = buffer.subarray(0, headerEnd).toString('utf8');
    buffer = buffer.subarray(headerEnd + 4);
    const [requestLine, ...headerLines] = headerText.split('\r\n');
    const [method, target] = (requestLine ?? '').split(' ');
    if (!method || !target) return null;
    const headers: Record<string, string> = {};
    for (const line of headerLines) {
      const colon = line.indexOf(':');
      if (colon > 0)
        headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
    const body = await readBody(headers);
    if (body === null) return null;
    return { method, target, headers, body };
  }
  async function readBody(headers: Record<string, string>): Promise<Buffer | null> {
    const length = Number(headers['content-length']);
    if (Number.isInteger(length) && length >= 0) {
      if (!(await waitFor(() => buffer.length >= length || ended))) return null;
      if (buffer.length < length) return null;
      const body = buffer.subarray(0, length);
      buffer = buffer.subarray(length);
      return body;
    }
    if (headers['transfer-encoding']?.toLowerCase().includes('chunked')) {
      const chunks: Buffer[] = [];
      for (;;) {
        if (!(await waitFor(() => buffer.includes('\r\n') || ended))) return null;
        const lineEnd = buffer.indexOf('\r\n');
        if (lineEnd === -1) return null;
        const size = Number.parseInt(
          buffer.subarray(0, lineEnd).toString('utf8').split(';')[0] ?? '',
          16,
        );
        buffer = buffer.subarray(lineEnd + 2);
        if (!Number.isFinite(size) || size < 0) return null;
        if (size === 0) {
          // Consume trailing CRLF (and any trailers).
          if (!(await waitFor(() => buffer.length >= 2 || ended))) return null;
          buffer = buffer.subarray(2);
          break;
        }
        if (!(await waitFor(() => buffer.length >= size + 2 || ended))) return null;
        if (buffer.length < size + 2) return null;
        chunks.push(buffer.subarray(0, size));
        buffer = buffer.subarray(size + 2);
      }
      return Buffer.concat(chunks);
    }
    return Buffer.alloc(0);
  }
  return { readRequest };
}

function tunnelError(socket: Duplex, status: number, message: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${message}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.end();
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
      const targetPort = target.port
        ? Number(target.port)
        : target.protocol === 'https:'
          ? 443
          : 80;
      if (
        config.allowedPorts &&
        config.allowedPorts.length > 0 &&
        !config.allowedPorts.includes(targetPort)
      ) {
        sendError(res, 403, 'port is not in the service contract');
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
          if (typeof parsed.model !== 'string' || !config.allowedModels.includes(parsed.model)) {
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
  server.on('clientError', (_error, socket) => {
    socket.destroy();
  });
  server.on('connect', (req, socket, head) => {
    // Swallow transport resets from clients that abort a
    // CONNECT before/while we dial upstream; without a
    // listener Node throws and the whole gateway dies.
    socket.on('error', () => {
      socket.destroy();
    });
    void (async () => {
      const authority = (req.url ?? '').toLowerCase();
      const allowed = (config.allowedConnectHosts ?? []).map((entry) => entry.toLowerCase());
      const serviceAllowed = (config.allowedServiceHosts ?? []).map((entry) => entry.toLowerCase());
      const sshAllowed = (config.allowedSshHosts ?? []).map((entry) => entry.toLowerCase());
      // Configuration conflict: an SSH target (or local
      // service) also listed as a model CONNECT authority.
      // Reject at once with a distinct status so the caller
      // sees a misconfiguration instead of a hung tunnel,
      // and unrelated allowlisted destinations keep working.
      if (
        (sshAllowed.includes(authority) || serviceAllowed.includes(authority)) &&
        allowed.includes(authority)
      ) {
        socket.write(
          'HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
        );
        socket.end();
        return;
      }
      const isService = serviceAllowed.includes(authority);
      if (sshAllowed.includes(authority) || isService) {
        // Declared SSH target or local service: raw TCP splice
        // only, pinned to a private IP. SSH authenticates the
        // host key; services terminate TLS themselves and are
        // restricted by the tool gate's reviewed read-only
        // command allowlist.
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
        const upstream = netConnect({ host: address, port });
        upstream.setTimeout(10_000, () => upstream.destroy());
        upstream.on('error', () => socket.destroy());
        upstream.on('close', () => socket.destroy());
        socket.on('close', () => upstream.destroy());
        upstream.once('connect', () => {
          upstream.setTimeout(0);
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head?.length) upstream.write(head);
          socket.pipe(upstream);
          upstream.pipe(socket);
        });
        return;
      }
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
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      // Inspect every tunneled request before forwarding to
      // the pinned IP; never splice a byte-transparent tunnel.
      const reader = createTunnelReader(socket, head ?? Buffer.alloc(0));
      for (;;) {
        const tunneled = await reader.readRequest();
        if (!tunneled) return;
        if (!ALLOWED_METHODS.has(tunneled.method)) {
          tunnelError(socket, 405, 'Method Not Allowed');
          return;
        }
        let pathname: string;
        try {
          pathname = new URL(tunneled.target, `http://${host}`).pathname;
        } catch {
          tunnelError(socket, 400, 'Bad Request');
          return;
        }
        if (!config.allowedPaths.includes(pathname)) {
          tunnelError(socket, 403, 'Forbidden');
          return;
        }
        if (tunneled.body.length > MAX_BODY_BYTES) {
          tunnelError(socket, 413, 'Payload Too Large');
          return;
        }
        if (tunneled.body.length > 0 && config.allowedModels.length > 0) {
          try {
            const parsed = JSON.parse(tunneled.body.toString('utf8')) as { model?: unknown };
            if (typeof parsed.model !== 'string' || !config.allowedModels.includes(parsed.model)) {
              tunnelError(socket, 403, 'Forbidden');
              return;
            }
          } catch {
            tunnelError(socket, 400, 'Bad Request');
            return;
          }
        }
        const keepAlive = !tunneled.headers['connection']?.toLowerCase().includes('close');
        const upstream = httpRequest(
          {
            hostname: address,
            port,
            path: tunneled.target,
            method: tunneled.method,
            headers: {
              ...tunneled.headers,
              host: `${host}:${port}`,
              'content-length': String(tunneled.body.length),
            },
          },
          (upstreamRes) => {
            const headerLines = Object.entries(upstreamRes.headers)
              .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
              .map(([name, value]) => `${name}: ${value}`);
            socket.write(
              `HTTP/1.1 ${upstreamRes.statusCode ?? 502} ${upstreamRes.statusMessage ?? ''}\r\n${headerLines.join('\r\n')}\r\n\r\n`,
            );
            // Node's HTTP client de-chunks upstream bodies, so a
            // chunked upstream response must be re-framed here.
            if (upstreamRes.headers['transfer-encoding']?.toLowerCase().includes('chunked')) {
              upstreamRes.on('data', (chunk: Buffer) => {
                socket.write(`${chunk.length.toString(16)}\r\n`);
                socket.write(chunk);
                socket.write('\r\n');
              });
              upstreamRes.on('end', () => {
                socket.write('0\r\n\r\n');
                if (!keepAlive) socket.end();
              });
            } else {
              upstreamRes.pipe(socket, { end: false });
              upstreamRes.on('end', () => {
                if (!keepAlive) socket.end();
              });
            }
          },
        );
        upstream.on('error', () => {
          tunnelError(socket, 502, 'Bad Gateway');
        });
        upstream.end(tunneled.body);
        // Wait for the response to finish before reading the
        // next request on this tunnel.
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 30_000);
          upstream.once('response', (upstreamRes) =>
            upstreamRes.once('end', () => {
              clearTimeout(timer);
              resolve(undefined);
            }),
          );
        });
        if (socket.destroyed || !keepAlive) return;
      }
    })();
  });
  return server;
}
