import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';
import { createSshProbeHandler } from '../src/ssh/execution.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('ssh_probe dispatch (09.0b)', () => {
  it('returns structured probe output and rejects unconfigured probes', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ssh-dispatch-'));
    writeFileSync(
      join(dir, 'targets.json'),
      JSON.stringify({
        targets: [
          {
            alias: 'synthetic-1',
            host: 'synthetic-1.internal',
            address: 'synthetic-sshd',
            port: 2222,
            username: 'argus-probe',
            identityRef: 'creds/id_ed25519',
            knownHostsRef: 'creds/known_hosts',
          },
        ],
      }),
    );
    const handler = createSshProbeHandler({
      targetsFile: join(dir, 'targets.json'),
      credentialRoot: dir,
      runner: async () => 'synthetic-healthy\n',
    });
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
        sshProbe: handler,
      },
      new FakePiProcess(),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'ssh-1',
          epoch: 1,
          op: 'ssh_probe',
          alias: 'synthetic-1',
          probe: 'health',
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { op: string; output: string };
      expect(body).toMatchObject({ op: 'ssh_probe', output: 'synthetic-healthy\n' });
      const bare = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'ssh-2',
          epoch: 1,
          op: 'ssh_probe',
          alias: 'synthetic-1',
          probe: 'health',
          lines: 999,
        }),
      });
      expect(bare.status).toBe(400);
    } finally {
      server.close();
    }
  });

  it('answers 501 when ssh probes are not wired', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ssh-dispatch-'));
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
      },
      new FakePiProcess(),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'ssh-3',
          epoch: 1,
          op: 'ssh_probe',
          alias: 'synthetic-1',
          probe: 'health',
        }),
      });
      expect(res.status).toBe(501);
    } finally {
      server.close();
    }
  });
});
