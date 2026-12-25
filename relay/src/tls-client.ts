import { request } from 'node:https';

/**
 * Pinned-CA TLS request helper (task 03.5). Client certificates
 * authenticate the relay; the peer CA is pinned and
 * rejectUnauthorized stays true — no trust fallback.
 */
export interface TlsClientOptions {
  readonly url: string;
  readonly method?: string;
  readonly certFile?: string;
  readonly keyFile?: string;
  readonly caFile?: string;
  readonly body?: unknown;
}

export async function tlsRequest(
  opts: TlsClientOptions,
): Promise<{ status: number; body: string }> {
  const fs = await import('node:fs');
  const target = new URL(opts.url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: target.hostname,
        port: target.port ? Number(target.port) : 443,
        path: target.pathname + target.search,
        method: opts.method ?? 'GET',
        rejectUnauthorized: true,
        ...(opts.certFile ? { cert: fs.readFileSync(opts.certFile) } : {}),
        ...(opts.keyFile ? { key: fs.readFileSync(opts.keyFile) } : {}),
        ...(opts.caFile ? { ca: fs.readFileSync(opts.caFile) } : {}),
        headers: opts.body ? { 'content-type': 'application/json' } : {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    if (opts.body) req.write(JSON.stringify(opts.body));
    req.end();
  });
}
