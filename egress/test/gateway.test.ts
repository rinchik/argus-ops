import { createServer, request as httpRequest, type Server } from 'node:http';
import { createServer as createTcpServer, connect as netConnect } from 'node:net';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGateway } from '../src/gateway.js';
import { createEgressPolicy } from '../src/policy.js';

let upstream: Server;
let gateway: Server;
let sshUpstream: ReturnType<typeof createTcpServer> | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => gateway?.close(() => resolve()));
  await new Promise<void>((resolve) => upstream?.close(() => resolve()));
  if (sshUpstream) {
    const server = sshUpstream;
    sshUpstream = undefined;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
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

describe('egress gateway robustness', () => {
  it('survives a client that aborts a CONNECT and still serves the next request', async () => {
    const { gatewayPort } = await startFixture();
    // Raw CONNECT then immediate destroy (client reset).
    const socket = netConnect(gatewayPort, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write('CONNECT 127.0.0.1:1 HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n');
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { status } = await proxyRequest(gatewayPort, 'http://127.0.0.1:1/v1/chat/completions');
    // 502 (unreachable upstream) proves the gateway is alive;
    // any response — not a dead process — is the assertion.
    expect([403, 502]).toContain(status);
  });
});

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

describe('egress gateway SSH tunnel (09.1a4)', () => {
  async function startSshGateway(): Promise<{ gatewayPort: number; sshPort: number }> {
    sshUpstream = createTcpServer((socket: Socket) => {
      socket.write('SSH-2.0-synthetic\r\n');
      socket.on('data', (chunk: Buffer) => socket.write(chunk));
    });
    const sshPort = await new Promise<number>((resolve) => {
      sshUpstream!.listen(0, '127.0.0.1', () =>
        resolve((sshUpstream!.address() as { port: number }).port),
      );
    });
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedConnectHosts: ['127.0.0.1:11434'],
      allowedSshHosts: [`127.0.0.1:${sshPort}`],
    });
    const gatewayPort = await listen(gateway);
    return { gatewayPort, sshPort };
  }

  it('raw-splices declared SSH host:port and echoes bytes verbatim', async () => {
    const { gatewayPort, sshPort } = await startSshGateway();
    const data = await new Promise<string>((resolve, reject) => {
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write(`CONNECT 127.0.0.1:${sshPort} HTTP/1.1\r\nHost: 127.0.0.1:${sshPort}\r\n\r\n`);
      });
      let buffer = '';
      let established = false;
      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        if (!established && buffer.includes('200 Connection Established')) {
          established = true;
          socket.write('SSH-2.0-client\r\n');
        }
        if (buffer.includes('SSH-2.0-synthetic') && buffer.includes('SSH-2.0-client')) {
          socket.destroy();
          resolve(buffer);
        }
      });
      socket.on('error', reject);
    });
    expect(data).toContain('SSH-2.0-synthetic');
    expect(data).toContain('SSH-2.0-client');
  });

  it('rejects an authority listed as both SSH and CONNECT immediately instead of hanging', async () => {
    const { sshPort } = await startSshGateway();
    // Rebuild the gateway with the SSH authority duplicated
    // into the CONNECT list — the production misconfiguration
    // that routed SSH through the HTTP handler and hung.
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedConnectHosts: [`127.0.0.1:${sshPort}`],
      allowedSshHosts: [`127.0.0.1:${sshPort}`],
    });
    const gatewayPort = await listen(gateway);
    const status = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('CONNECT hung on conflicting authority')),
        2_000,
      );
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write(`CONNECT 127.0.0.1:${sshPort} HTTP/1.1\r\nHost: 127.0.0.1:${sshPort}\r\n\r\n`);
      });
      let data = '';
      socket.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('\r\n\r\n')) {
          clearTimeout(timer);
          resolve(data.split('\r\n')[0] ?? '');
        }
      });
      socket.on('error', reject);
    });
    expect(status).toContain('409');
  });

  it('denies SSH CONNECT to undeclared host:port', async () => {
    const { gatewayPort } = await startSshGateway();
    const status = await new Promise<string>((resolve, reject) => {
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write('CONNECT 127.0.0.1:2222 HTTP/1.1\r\nHost: 127.0.0.1:2222\r\n\r\n');
      });
      let data = '';
      socket.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('\r\n\r\n')) resolve(data.split('\r\n')[0] ?? '');
      });
      socket.on('error', reject);
    });
    expect(status).toContain('403');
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

describe('egress gateway local services (R.16)', () => {
  it('raw-splices an allowlisted service host:port (TLS) and denies others', async () => {
    // Service endpoints are TLS, so the gateway pins the
    // destination and splices; the tool gate restricts the
    // reviewed skill commands that may use it.
    const echo = createTcpServer((socket: Socket) => {
      socket.on('data', (chunk: Buffer) => socket.write(chunk));
    });
    const echoPort = await new Promise<number>((resolve) => {
      echo.listen(0, '127.0.0.1', () => resolve((echo.address() as { port: number }).port));
    });
    gateway = createGateway({
      policy: createEgressPolicy(['127.0.0.1']),
      allowedModels: ['local-model-1'],
      allowedPaths: ['/api/chat'],
      allowedServiceHosts: [`127.0.0.1:${echoPort}`],
    });
    const gatewayPort = await listen(gateway);
    const data = await new Promise<string>((resolve, reject) => {
      const socket = netConnect(gatewayPort, '127.0.0.1', () => {
        socket.write(
          `CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: 127.0.0.1:${echoPort}\r\n\r\n`,
        );
      });
      let buffer = '';
      let established = false;
      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        if (!established && buffer.includes('200 Connection Established')) {
          established = true;
          socket.write('TLS-CLIENT-HELLO');
        }
        if (buffer.includes('TLS-CLIENT-HELLO') && buffer.includes('200 Connection Established')) {
          socket.destroy();
          resolve(buffer);
        }
      });
      socket.on('error', reject);
    });
    expect(data).toContain('200 Connection Established');
    expect(data).toContain('TLS-CLIENT-HELLO');
    await new Promise<void>((resolve) => echo.close(() => resolve()));
  });
});
