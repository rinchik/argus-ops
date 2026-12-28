import { createServer as createTcpServer, connect as netConnect, type Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { connectThroughProxy } from '../src/ssh-proxy.js';

let upstream: ReturnType<typeof createTcpServer> | undefined;
let proxy: ReturnType<typeof createTcpServer> | undefined;

afterEach(async () => {
  for (const server of [upstream, proxy]) {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  upstream = undefined;
  proxy = undefined;
});

function listen(server: ReturnType<typeof createTcpServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as { port: number }).port),
    );
  });
}

describe('ssh-proxy CONNECT helper (09.1a4)', () => {
  it('tunnels stdio through a CONNECT proxy to the target', async () => {
    upstream = createTcpServer((socket: Socket) => {
      socket.write('SSH-2.0-synthetic\r\n');
      socket.on('data', (chunk: Buffer) => socket.write(chunk));
    });
    const upstreamPort = await listen(upstream);
    proxy = createTcpServer((client: Socket) => {
      let header = Buffer.alloc(0);
      client.once('data', (chunk: Buffer) => {
        header = chunk;
        const end = header.indexOf('\r\n\r\n');
        if (end === -1) return;
        const authority = header
          .subarray(0, end)
          .toString('utf8')
          .split('\r\n')[0]!
          .split(' ')[1]!;
        const [host, portRaw] = authority.split(':');
        const target = netConnect(Number(portRaw), host!, () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          client.pipe(target);
          target.pipe(client);
        });
        target.on('error', () => client.destroy());
      });
    });
    const proxyPort = await listen(proxy);

    const input = new PassThrough();
    const output = new PassThrough();
    const received = new Promise<string>((resolve) => {
      let data = '';
      output.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
        if (data.includes('SSH-2.0-synthetic') && data.includes('SSH-2.0-client')) resolve(data);
      });
    });
    const done = connectThroughProxy(
      { proxyHost: '127.0.0.1', proxyPort, targetHost: '127.0.0.1', targetPort: upstreamPort },
      input,
      output,
    );
    input.write('SSH-2.0-client\r\n');
    await expect(received).resolves.toContain('SSH-2.0-synthetic');
    input.end();
    await expect(done).resolves.toBeUndefined();
  });

  it('rejects a non-200 CONNECT response', async () => {
    proxy = createTcpServer((client: Socket) => {
      client.once('data', () => {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      });
    });
    const proxyPort = await listen(proxy);
    await expect(
      connectThroughProxy(
        { proxyHost: '127.0.0.1', proxyPort, targetHost: '127.0.0.1', targetPort: 22 },
        new PassThrough(),
        new PassThrough(),
      ),
    ).rejects.toThrow('CONNECT denied');
  });
});
