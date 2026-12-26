import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fenceLeaseCheck, hashNonce, readOwnershipJournal } from '../src/ownership.js';
import { createWorkerRuntime } from '../src/runtime.js';
import { generateSelfSignedIdentity } from '../../src/bridge/certs.js';

let dir: string;
afterEach(() => {
  vi.unstubAllEnvs();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function setupFence(state: string, epoch: number, nonce: string, fenceOwner = 'browser') {
  dir = mkdtempSync(join(tmpdir(), 'argus-fence-'));
  const fenceDir = join(dir, 'fence');
  mkdirSync(join(fenceDir, 'lock'), { recursive: true });
  writeFileSync(
    join(fenceDir, 'lock', 'owner.json'),
    JSON.stringify({ owner: fenceOwner, nonce, generation: 1 }),
  );
  writeFileSync(
    join(fenceDir, 'journal.json'),
    JSON.stringify({ state, epoch, nonceHash: hashNonce(nonce), owner: state }),
  );
  return fenceDir;
}

describe('worker fence/journal ownership (04.9b2)', () => {
  it('accepts only browser state with matching nonce and epoch', () => {
    const fenceDir = setupFence('browser', 7, 'nonce-abc');
    const check = fenceLeaseCheck(fenceDir);
    expect(check()).toBe(true);
    expect(check(7)).toBe(true);
    expect(check(6)).toBe(false); // stale epoch
    expect(readOwnershipJournal(fenceDir)?.epoch).toBe(7);
  });

  it('denies cli ownership, nonce mismatch, and missing fence', () => {
    expect(fenceLeaseCheck(setupFence('cli', 1, 'n1', 'cli'))()).toBe(false);
    const fenceDir = setupFence('browser', 1, 'n1');
    writeFileSync(
      join(fenceDir, 'journal.json'),
      JSON.stringify({
        state: 'browser',
        epoch: 1,
        nonceHash: hashNonce('other'),
        owner: 'browser',
      }),
    );
    expect(fenceLeaseCheck(fenceDir)()).toBe(false);
    expect(fenceLeaseCheck(join(dir, 'absent'))()).toBe(false);
  });

  it('runtime refuses to spawn without a held fence lease', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-runtime-fence-'));
    const identity = generateSelfSignedIdentity('worker-fence-test');
    writeFileSync(join(dir, 'cert.pem'), identity.certPem);
    writeFileSync(join(dir, 'key.pem'), identity.keyPem);
    vi.stubEnv('WORKER_PROVIDER_ENDPOINTS', 'http://127.0.0.1:11434/v1');
    vi.stubEnv('WORKER_PROVIDER_MODELS', 'local-1');
    const runtime = createWorkerRuntime(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: process.execPath,
        piAgentDir: join(dir, 'agent'),
        piSessionDir: join(dir, 'sessions'),
        executionPort: 0,
        executionCertFile: join(dir, 'cert.pem'),
        executionKeyFile: join(dir, 'key.pem'),
        allowedClientFingerprints: ['aa'.repeat(32)],
        journalDir: join(dir, 'journal'),
        fenceDir: join(dir, 'no-fence'),
      },
      {},
    );
    expect(() => runtime.verifyOwnership()).toThrow(/ownership lease not held/);
  });

  it('runtime rejects an invalid configured manifest', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-runtime-manifest-'));
    vi.stubEnv('WORKER_PROVIDER_ENDPOINTS', 'http://127.0.0.1:11434/v1');
    vi.stubEnv('WORKER_PROVIDER_MODELS', 'local-1');
    const manifest = join(dir, 'manifest.json');
    writeFileSync(
      manifest,
      JSON.stringify({
        agentDir: { source: '/', target: '/', readOnly: true },
        sessionsDir: { source: '/x', target: '/x', readOnly: false },
        memoryDirs: [],
        projectRoots: [],
        fenceDir: '/fence',
      }),
    );
    expect(() =>
      createWorkerRuntime(
        {
          workerId: 'worker-1',
          enabled: true,
          piExecutable: process.execPath,
          piAgentDir: join(dir, 'agent'),
          piSessionDir: join(dir, 'sessions'),
          executionPort: 0,
          executionCertFile: join(dir, 'cert.pem'),
          executionKeyFile: join(dir, 'key.pem'),
          allowedClientFingerprints: ['aa'.repeat(32)],
          journalDir: join(dir, 'journal'),
          profileManifest: manifest,
        },
        {},
      ),
    ).toThrow(/invalid profile mount manifest/);
  });
});
