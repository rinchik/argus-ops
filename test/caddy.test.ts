import Fastify from 'fastify';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createCaddyListener } from '../src/api/caddy.js';
import { generateSelfSignedIdentity } from '../src/bridge/certs.js';

it('requires the dedicated proxy identity and preserves Fastify hooks and request bodies', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'argus-caddy-'));
  const server = generateSelfSignedIdentity('test-server');
  const client = generateSelfSignedIdentity('test-client');
  const other = generateSelfSignedIdentity('untrusted');
  writeFileSync(join(dir, 'server.crt'), server.certPem);
  writeFileSync(join(dir, 'server.key'), server.keyPem);
  writeFileSync(join(dir, 'client.crt'), client.certPem);
  const api = Fastify();
  let requests = 0;
  api.addHook('onRequest', async (req, reply) => {
    requests++;
    if (req.headers.host !== 'proxy.test') reply.code(421).send();
  });
  api.post('/test', async (req) => req.body);
  await api.ready();
  const listener = createCaddyListener(api, dir);
  try {
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const address = listener.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    const call = (identity?: typeof client, host = 'proxy.test') =>
      new Promise<[number | undefined, string]>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: address.port,
            method: 'POST',
            path: '/test',
            agent: false,
            servername: 'localhost',
            ca: server.certPem,
            cert: identity?.certPem,
            key: identity?.keyPem,
            headers: { Host: host, 'Content-Type': 'application/json' },
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => (text += chunk));
            res.on('end', () => resolve([res.statusCode, text]));
          },
        );
        req.on('error', reject);
        req.end('{"ok":true}');
      });
    await expect(call()).rejects.toThrow();
    await expect(call(other)).rejects.toThrow();
    expect(requests).toBe(0);
    expect((await call(client, 'wrong.test'))[0]).toBe(421);
    expect(await call(client)).toEqual([200, '{"ok":true}']);
    expect(requests).toBe(2);
  } finally {
    listener.close();
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
