import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect as netConnect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGateway } from '../src/gateway.js';
import { createEgressPolicy } from '../src/policy.js';

let upstream: Server;
let gateway: Server;

afterEach(async () => {
  await new Promise<void>((resolve) => gateway?.close(() => resolve()));
  await new Promise<void>((resolve) => upstream?.close(() => resolve()));
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

function proxyRequest(
  gatewayPort: number,
  absoluteUrl: string,
  init: { method?: string; body?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: gatewayPort,
        path: absoluteUrl,
        method: init.method ?? 'GET',
        headers: init.body
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(init.body) }
          : {},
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
    if (init.body) req.write(init.body);
    req.end();
  });
}

async function startFixture(): Promise<{
  gatewayUrl: string;
  gatewayPort: number;
  upstreamPort: number;
}> {
  upstream = createServer((req, res) => {
    if (req.url === '/api/redirect-external') {
      res.writeHead(302, { location: 'http://8.8.8.8/steal' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  const upstreamPort = await listen(upstream);
  gateway = createGateway({
    policy: createEgressPolicy(['127.0.0.1']),
    allowedModels: ['local-model-1'],
    allowedPaths: ['/api/chat', '/api/generate', '/api/tags', '/api/redirect-external'],
  });
  const gatewayPort = await listen(gateway);
  return { gatewayUrl: `http://127.0.0.1:${gatewayPort}`, gatewayPort, upstreamPort };
}

describe('egress gateway (04.4)', () => {
  it('forwards allowlisted chat requests with allowlisted models', async () => {
    const { gatewayPort, upstreamPort } = await startFixture();
    const res = await proxyRequest(gatewayPort, `http://127.0.0.1:${upstreamPort}/api/chat`, {
      method: 'POST',
      body: JSON.stringify({ model: 'local-model-1', prompt: 'hi' }),
    });
    expect(res.status).toBe(200);
  });

  it('denies model management paths and external hosts', async () => {
    const { gatewayPort, upstreamPort } = await startFixture();
    const pull = await proxyRequest(gatewayPort, `http://127.0.0.1:${upstreamPort}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model: 'local-model-1' }),
    });
    expect(pull.status).toBe(403);
    const external = await proxyRequest(gatewayPort, 'http://93.184.216.34/api/chat', {
      method: 'POST',
      body: JSON.stringify({ model: 'local-model-1' }),
    });
    expect(external.status).toBe(403);
  });

  it('denies missing and null models on the absolute-URI path', async () => {
    const { gatewayPort, upstreamPort } = await startFixture();
    const missing = await proxyRequest(gatewayPort, `http://127.0.0.1:${upstreamPort}/api/chat`, {
      method: 'POST',
      body: JSON.stringify({ prompt: 'hi' }),
    });
    expect(missing.status).toBe(403);
    const nullModel = await proxyRequest(gatewayPort, `http://127.0.0.1:${upstreamPort}/api/chat`, {
      method: 'POST',
      body: JSON.stringify({ model: null, prompt: 'hi' }),
    });
    expect(nullModel.status).toBe(403);
  });

  it('denies unallowlisted models and CONNECT', async () => {
    const { gatewayPort, upstreamPort } = await startFixture();
    const res = await proxyRequest(gatewayPort, `http://127.0.0.1:${upstreamPort}/api/chat`, {
      method: 'POST',
      body: JSON.stringify({ model: 'cloud-model' }),
    });
    expect(res.status).toBe(403);
    await expect(
      new Promise<string>((resolve, reject) => {
        const socket = netConnect(gatewayPort, '127.0.0.1', () => {
          socket.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n');
        });
        let data = '';
        socket.on('data', (chunk: Buffer) => {
          data += chunk.toString('utf8');
          if (data.includes('\r\n\r\n')) resolve(data.split('\r\n')[0] ?? '');
        });
        socket.on('error', reject);
      }),
    ).resolves.toContain('403');
  });

  it('allows CONNECT only for exact allowlisted host:port pairs (04.9e3)', async () => {
    const fixture = await startFixture();
    const firstGateway = gateway;
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedConnectHosts: [`127.0.0.1:${fixture.upstreamPort}`],
    });
    const gatewayPort = await listen(gateway);
    const status = await new Promise<string>((resolve, reject) => {
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write(
          `CONNECT 127.0.0.1:${fixture.upstreamPort} HTTP/1.1\r\nHost: 127.0.0.1:${fixture.upstreamPort}\r\n\r\n`,
        );
      });
      let data = '';
      socket.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('200 Connection Established')) {
          socket.write('GET /api/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
        }
        if (data.includes('"ok":true')) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on('error', reject);
    });
    await new Promise<void>((resolve) => firstGateway.close(() => resolve()));
    expect(status).toContain('200 Connection Established');
    expect(status).toContain('"ok":true');
  });

  it('denies redirects to non-allowlisted targets', async () => {
    const { gatewayPort, upstreamPort } = await startFixture();
    const res = await proxyRequest(
      gatewayPort,
      `http://127.0.0.1:${upstreamPort}/api/redirect-external`,
    );
    expect(res.status).toBe(403);
  });
});

describe('egress gateway CONNECT inspection (04.9e7a)', () => {
  async function tunnel(
    gatewayPort: number,
    upstreamPort: number,
    request: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write(
          `CONNECT 127.0.0.1:${upstreamPort} HTTP/1.1\r\nHost: 127.0.0.1:${upstreamPort}\r\n\r\n`,
        );
      });
      let data = '';
      const onData = (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('200 Connection Established')) {
          socket.removeListener('data', onData);
          socket.write(request);
          socket.once('data', (rest: Buffer) => {
            data += rest.toString('utf8');
            socket.destroy();
            resolve(data);
          });
        }
      };
      socket.on('data', onData);
      socket.on('error', reject);
    });
  }

  it('forwards a valid tunneled chat request to the pinned IP', async () => {
    const fixture = await startFixture();
    const firstGateway = gateway;
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedConnectHosts: [`127.0.0.1:${fixture.upstreamPort}`],
    });
    const gatewayPort = await listen(gateway);
    const body = JSON.stringify({ model: 'local-model-1', prompt: 'hi' });
    const data = await tunnel(
      gatewayPort,
      fixture.upstreamPort,
      `POST /api/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
    );
    expect(data).toContain('200');
    expect(data).toContain('"ok":true');
    await new Promise<void>((resolve) => firstGateway.close(() => resolve()));
  });

  it('denies tunneled model-management paths and unapproved models', async () => {
    const fixture = await startFixture();
    const firstGateway = gateway;
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedConnectHosts: [`127.0.0.1:${fixture.upstreamPort}`],
    });
    const gatewayPort = await listen(gateway);
    const pullBody = JSON.stringify({ model: 'local-model-1' });
    const pull = await tunnel(
      gatewayPort,
      fixture.upstreamPort,
      `POST /api/pull HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(pullBody)}\r\nConnection: close\r\n\r\n${pullBody}`,
    );
    expect(pull).toContain('403');
    const badModel = JSON.stringify({ model: 'cloud-model' });
    const denied = await tunnel(
      gatewayPort,
      fixture.upstreamPort,
      `POST /api/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(badModel)}\r\nConnection: close\r\n\r\n${badModel}`,
    );
    expect(denied).toContain('403');
    await new Promise<void>((resolve) => firstGateway.close(() => resolve()));
  });
});
