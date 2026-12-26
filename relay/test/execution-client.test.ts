import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../../worker/src/execution-server.js';
import { FakePiProcess } from '../../worker/src/pi-process.js';
import { generateSelfSignedIdentity } from '../../src/bridge/certs.js';
import { createExecutionClient } from '../src/execution-client.js';
import { EventProjector } from '../src/projection.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function writeIdentity(name: string): { certFile: string; keyFile: string; fingerprint: string } {
  const identity = generateSelfSignedIdentity(name);
  const certFile = join(dir, `${name}.crt`);
  const keyFile = join(dir, `${name}.key`);
  writeFileSync(certFile, identity.certPem);
  writeFileSync(keyFile, identity.keyPem);
  return { certFile, keyFile, fingerprint: identity.fingerprint };
}

describe('execution client + projection (03.5)', () => {
  it('sends commands and fetches projected events over mTLS', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-relay-'));
    const ca = writeIdentity('ca');
    const worker = writeIdentity('worker');
    const relay = writeIdentity('relay');
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        certFile: worker.certFile,
        keyFile: worker.keyFile,
        allowedClientFingerprints: [relay.fingerprint],
        journalDir: join(dir, 'journal'),
      },
      new FakePiProcess(),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const client = createExecutionClient({
        workerUrl: `https://127.0.0.1:${port}`,
        certFile: relay.certFile,
        keyFile: relay.keyFile,
        caFile: worker.certFile,
      });
      const sent = await client.sendCommand({
        protocolVersion: 1,
        kind: 'request',
        id: 'cmd-9',
        epoch: 0,
        op: 'submit',
        sessionId: 'session-9',
        prompt: 'hello',
      });
      expect(sent.status).toBe(200);
      const events = await client.fetchEvents('run-cmd-9');
      expect(events.length).toBeGreaterThan(0);
      expect(events.some((e) => (e as { type?: string }).type === 'run.done')).toBe(true);
    } finally {
      server.close();
    }
    void ca;
  });

  it('drops reasoning and withholds split deltas until commit', () => {
    const projector = new EventProjector();
    expect(projector.push({ type: 'run.reasoning', text: 'secret thought' })).toEqual([]);
    expect(projector.push({ type: 'run.delta', text: 'part-one-' })).toEqual([]);
    const committed = projector.push({ type: 'run.done' });
    expect(committed).toEqual([{ type: 'run.delta', text: 'part-one-' }, { type: 'run.done' }]);
  });

  it('withholds the buffered tail on stop', () => {
    const projector = new EventProjector();
    projector.push({ type: 'run.delta', text: 'uncommitted' });
    projector.stop();
    expect(projector.push({ type: 'run.done' })).toEqual([{ type: 'run.done' }]);
  });
});
