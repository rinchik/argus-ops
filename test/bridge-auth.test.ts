import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:https';
import type { Server } from 'node:https';
import { afterEach, describe, expect, it } from 'vitest';
import { generateSelfSignedIdentity } from '../src/bridge/certs.js';
import { createBridgeListener } from '../src/bridge/listener.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';

let dir: string;
let store: Store;
let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function startBridge(): Promise<{ port: number; cert: string; key: string }> {
  dir = mkdtempSync(join(tmpdir(), 'argus-bridge-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const serverIdentity = generateSelfSignedIdentity('argus-bridge-server');
  const certFile = join(dir, 'server-cert.pem');
  const keyFile = join(dir, 'server-key.pem');
  writeFileSync(certFile, serverIdentity.certPem);
  writeFileSync(keyFile, serverIdentity.keyPem);
  server = createBridgeListener(
    store,
    { enabled: true, port: 0, certFile, keyFile },
    createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
  );
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  return { port: address.port, cert: serverIdentity.certPem, key: serverIdentity.keyPem };
}

function call(
  port: number,
  path: string,
  opts: { cert?: string; key?: string; body?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: opts.body ? 'POST' : 'GET',
        rejectUnauthorized: false,
        ...(opts.cert ? { cert: opts.cert, key: opts.key } : {}),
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
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe('bridge enrollment and listener (03.3)', () => {
  it('rejects anonymous and unknown peers', async () => {
    const { port } = await startBridge();
    expect((await call(port, '/bridge/status')).status).toBe(401);
    const stranger = generateSelfSignedIdentity('stranger');
    expect(
      (await call(port, '/bridge/status', { cert: stranger.certPem, key: stranger.keyPem })).status,
    ).toBe(401);
  });

  it('rejects execution-role identities on the bridge', async () => {
    const { port } = await startBridge();
    const worker = generateSelfSignedIdentity('fake-worker');
    store.enrollBridgeIdentity({
      fingerprint: worker.fingerprint,
      role: 'execution-client',
      label: 'fake-worker',
      workerId: 'worker-1',
    });
    expect(
      (await call(port, '/bridge/status', { cert: worker.certPem, key: worker.keyPem })).status,
    ).toBe(403);
  });

  it('accepts an enrolled bridge client and rejects stale epochs', async () => {
    const { port } = await startBridge();
    const relay = generateSelfSignedIdentity('fake-relay');
    store.enrollBridgeIdentity({
      fingerprint: relay.fingerprint,
      role: 'bridge-client',
      label: 'fake-relay',
      epoch: 3,
    });
    const status = await call(port, '/bridge/status', {
      cert: relay.certPem,
      key: relay.keyPem,
    });
    expect(status.status).toBe(200);
    expect(JSON.parse(status.body)).toEqual({ enabled: true, identities: { total: 1, active: 1 } });

    const stale = await call(port, '/bridge/register', {
      cert: relay.certPem,
      key: relay.keyPem,
      body: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'r1',
        epoch: 2,
        op: 'register',
        workerId: 'worker-1',
        version: '0.1.0',
        capabilities: [],
      }),
    });
    expect(stale.status).toBe(409);

    const ok = await call(port, '/bridge/register', {
      cert: relay.certPem,
      key: relay.keyPem,
      body: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'r1',
        epoch: 3,
        op: 'register',
        workerId: 'worker-1',
        version: '0.1.0',
        capabilities: [],
      }),
    });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ accepted: true });
  });

  it('revocation invalidates an enrolled identity', async () => {
    const { port } = await startBridge();
    const relay = generateSelfSignedIdentity('fake-relay-2');
    store.enrollBridgeIdentity({
      fingerprint: relay.fingerprint,
      role: 'bridge-client',
      label: 'r',
    });
    expect(store.revokeBridgeIdentity(relay.fingerprint)).toBe(true);
    expect(
      (await call(port, '/bridge/status', { cert: relay.certPem, key: relay.keyPem })).status,
    ).toBe(401);
  });
});
