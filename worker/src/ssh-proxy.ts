import { connect } from 'node:net';
import type { Readable } from 'node:stream';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

/**
 * SSH ProxyCommand helper (09.1a4). The worker's ssh client
 * cannot reach host-reachable SSH targets directly: it sits on
 * internal-only networks. This helper CONNECTs through the
 * scoped egress gateway (raw tunnel, exact host:port only),
 * then splices stdio to the tunnel. It carries no credentials
 * and never parses SSH; the ssh client still enforces
 * StrictHostKeyChecking and IdentitiesOnly. Pi's process never
 * runs it — only the worker-side probe runner does.
 */
export interface SshProxyTarget {
  readonly proxyHost: string;
  readonly proxyPort: number;
  readonly targetHost: string;
  readonly targetPort: number;
}

export function connectThroughProxy(
  target: SshProxyTarget,
  input: Readable,
  output: Writable,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(target.proxyPort, target.proxyHost, () => {
      socket.write(
        `CONNECT ${target.targetHost}:${target.targetPort} HTTP/1.1\r\n` +
          `Host: ${target.targetHost}:${target.targetPort}\r\n\r\n`,
      );
    });
    let header = Buffer.alloc(0);
    let settled = false;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };
    socket.once('error', fail);
    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf('\r\n\r\n');
      if (end === -1) {
        if (header.length > 8192) fail(new Error('ssh proxy response too large'));
        return;
      }
      const statusLine = header.subarray(0, end).toString('utf8').split('\r\n')[0] ?? '';
      if (!/^HTTP\/1\.1 200\b/.test(statusLine)) {
        fail(new Error('ssh proxy CONNECT denied'));
        return;
      }
      settled = true;
      socket.removeAllListeners('data');
      const rest = header.subarray(end + 4);
      if (rest.length) output.write(rest);
      input.pipe(socket);
      socket.pipe(output);
      socket.once('close', () => resolve());
      socket.once('error', () => resolve());
    });
  });
}

function parseTarget(argv: readonly string[]): SshProxyTarget {
  const [proxyHost, proxyPortRaw, targetHost, targetPortRaw] = argv;
  const proxyPort = Number(proxyPortRaw);
  const targetPort = Number(targetPortRaw);
  if (
    !proxyHost ||
    !targetHost ||
    !Number.isInteger(proxyPort) ||
    proxyPort < 1 ||
    proxyPort > 65535 ||
    !Number.isInteger(targetPort) ||
    targetPort < 1 ||
    targetPort > 65535 ||
    /\s/.test(proxyHost) ||
    /\s/.test(targetHost) ||
    proxyHost.startsWith('-') ||
    targetHost.startsWith('-')
  ) {
    throw new Error(
      'usage: ssh-proxy <proxyHost> <proxyPort> <targetHost> <targetPort>',
    );
  }
  return { proxyHost, proxyPort, targetHost, targetPort };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  connectThroughProxy(parseTarget(process.argv.slice(2)), process.stdin, process.stdout).catch(
    () => process.exit(1),
  );
}
