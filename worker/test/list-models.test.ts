import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('list_models (09.1a3)', () => {
  it('returns the worker allowlist without an ownership lease', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-list-models-'));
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
        modelAllowlist: ['fake-local/fake-1', 'fake-2'],
        leaseCheck: () => false,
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
          id: 'models-1',
          epoch: 1,
          op: 'list_models',
        }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        op: 'list_models',
        models: ['fake-local/fake-1', 'fake-2'],
      });
    } finally {
      server.close();
    }
  });
});
