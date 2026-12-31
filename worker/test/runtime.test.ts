import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpsRequest } from 'node:https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyLocalCompactionBudget, createWorkerRuntime } from '../src/runtime.js';
import { generateSelfSignedIdentity } from '../../src/bridge/certs.js';

const FAKE_PI = fileURLToPath(new URL('./fixtures/fake-pi.mjs', import.meta.url));

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function postHttps(
  port: number,
  path: string,
  body: unknown,
  client: { certPem: string; keyPem: string },
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = httpsRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        rejectUnauthorized: false,
        cert: client.certPem,
        key: client.keyPem,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            json: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

describe('worker runtime composition (04.9b)', () => {
  it('routes a typed mTLS submit to the real Pi process and shuts down cleanly', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-runtime-'));
    const serverIdentity = generateSelfSignedIdentity('worker-test');
    const clientIdentity = generateSelfSignedIdentity('relay-test');
    const certFile = join(dir, 'cert.pem');
    const keyFile = join(dir, 'key.pem');
    writeFileSync(certFile, serverIdentity.certPem);
    writeFileSync(keyFile, serverIdentity.keyPem);
    vi.stubEnv('WORKER_PROVIDER_ENDPOINTS', 'http://127.0.0.1:11434/v1');
    vi.stubEnv('WORKER_PROVIDER_MODELS', 'local-1');
    vi.stubEnv('WORKER_PROVIDER_MODALITIES', 'text');
    let lease = true;
    const runtime = createWorkerRuntime(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: process.execPath,
        piAgentDir: join(dir, 'agent'),
        piSessionDir: join(dir, 'sessions'),
        executionPort: 0,
        executionCertFile: certFile,
        executionKeyFile: keyFile,
        allowedClientFingerprints: [clientIdentity.fingerprint],
        journalDir: join(dir, 'journal'),
      },
      { leaseCheck: () => lease, piArgsPrefix: [FAKE_PI], homeDir: join(dir, 'home') },
    );
    try {
      await runtime.supervisor.start();
      expect(runtime.supervisor.currentState).toBe('running');
      await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
      const port = (runtime.server.address() as { port: number }).port;
      const res = await postHttps(
        port,
        '/commands',
        {
          protocolVersion: 1,
          kind: 'request',
          id: 'rt-1',
          epoch: 2,
          op: 'submit',
          // No sessionId: a fresh session is started. A supplied
          // but unknown id is rejected instead (09.1a4).
          prompt: 'hello runtime',
          modelId: 'fake-local/local-1',
        },
        clientIdentity,
      );
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({
        op: 'submit',
        runId: 'run-rt-1',
        sessionId: 'synthetic-session-1',
      });
      // Events are spooled for cursor replay over the same mTLS channel;
      // poll briefly because the Pi child streams asynchronously.
      let events: { events: { type: string }[] } = { events: [] };
      for (let attempt = 0; attempt < 20 && events.events.length < 3; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        events = await new Promise<{ events: { type: string }[] }>((resolve, reject) => {
          const req = httpsRequest(
            {
              host: '127.0.0.1',
              port,
              path: '/events?runId=run-rt-1&afterCursor=0',
              rejectUnauthorized: false,
              cert: clientIdentity.certPem,
              key: clientIdentity.keyPem,
            },
            (resp) => {
              const chunks: Buffer[] = [];
              resp.on('data', (c: Buffer) => chunks.push(c));
              resp.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
            },
          );
          req.on('error', reject);
          req.end();
        });
      }
      // Fake Pi emits thinking before the answer, matching real Pi
      // ordering; run.thinking must stay separate from run.delta.
      expect(events.events.map((e) => e.type)).toEqual([
        'run.started',
        // thinking start + delta + end, then answer deltas
        'run.thinking',
        'run.thinking',
        'run.thinking',
        'run.delta',
        'run.delta',
        'run.delta',
        'run.done',
      ]);
      lease = false;
      const denied = await postHttps(
        port,
        '/commands',
        {
          protocolVersion: 1,
          kind: 'request',
          id: 'rt-2',
          epoch: 2,
          op: 'submit',
          sessionId: 's',
          prompt: 'x',
        },
        clientIdentity,
      );
      expect(denied.status).toBe(403);
      await runtime.stop();
      expect(runtime.supervisor.currentState).toBe('closed');
    } catch (error) {
      await runtime.stop().catch(() => undefined);
      throw error;
    }
  });

  it('requires a provider policy when enabled', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-runtime-'));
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
        },
        { leaseCheck: () => true },
      ),
    ).toThrow();
  });
});

describe('prepareRuntimeAgentDir (04.9e7a)', () => {
  it('copies profile config into a writable runtime dir', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    writeFileSync(join(profile, 'settings.json'), '{"defaultProvider":"fake-local"}');
    writeFileSync(join(profile, 'models.json'), '{"providers":{}}');
    expect(prepareRuntimeAgentDir(profile, runtime)).toBe(runtime);
    expect(readFileSync(join(runtime, 'settings.json'), 'utf8')).toContain('fake-local');
    expect(readFileSync(join(runtime, 'models.json'), 'utf8')).toContain('providers');
  });

  it('applies a local compaction working budget to the runtime copy only (R.26)', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    const profileSettings = JSON.stringify({
      compaction: { enabled: true, reserveTokens: 49152, keepRecentTokens: 16000 },
    });
    writeFileSync(join(profile, 'settings.json'), profileSettings);
    writeFileSync(
      join(profile, 'models.json'),
      JSON.stringify({
        providers: {
          ollama: {
            models: [
              { id: 'big-local:30b', contextWindow: 262144 },
              { id: 'small-local:2b', contextWindow: 16384 },
            ],
          },
        },
      }),
    );
    prepareRuntimeAgentDir(profile, runtime);
    const runtimeSettings = JSON.parse(readFileSync(join(runtime, 'settings.json'), 'utf8')) as {
      compaction: {
        enabled: boolean;
        reserveTokens: number;
        keepRecentTokens: number;
        modelOverrides: Record<string, { reserveTokens: number; keepRecentTokens: number }>;
      };
    };
    // Owner enabled flag and ordinary settings survive; only a
    // per-model working budget is added for large windows.
    expect(runtimeSettings.compaction.enabled).toBe(true);
    expect(runtimeSettings.compaction.reserveTokens).toBe(49152);
    expect(runtimeSettings.compaction.modelOverrides['ollama/big-local:30b']).toEqual({
      reserveTokens: 262144 - 32768,
      keepRecentTokens: 8000,
    });
    // Windows already at/below the budget keep owner settings.
    expect(runtimeSettings.compaction.modelOverrides['ollama/small-local:2b']).toBeUndefined();
    // The shared profile file is never modified.
    expect(readFileSync(join(profile, 'settings.json'), 'utf8')).toBe(profileSettings);
  });

  it('adapts only allowlisted loopback endpoints in the runtime models copy (09.1a4)', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    const source = JSON.stringify({
      providers: {
        'fake-local': { baseUrl: 'http://127.0.0.1:11434/v1', models: [] },
        other: { baseUrl: 'http://127.0.0.1:9999/v1', models: [] },
      },
    });
    writeFileSync(join(profile, 'models.json'), source);
    prepareRuntimeAgentDir(profile, runtime, {
      allowedEndpoints: ['http://host.docker.internal:11434/v1'],
    });
    const adapted = JSON.parse(readFileSync(join(runtime, 'models.json'), 'utf8')) as {
      providers: Record<string, { baseUrl: string }>;
    };
    expect(adapted.providers['fake-local']?.baseUrl).toBe('http://host.docker.internal:11434/v1');
    // Unapproved loopback port is left verbatim (fail closed).
    expect(adapted.providers['other']?.baseUrl).toBe('http://127.0.0.1:9999/v1');
    // The shared profile file is never modified.
    expect(readFileSync(join(profile, 'models.json'), 'utf8')).toBe(source);
  });

  it('masks apiKeys for providers whose endpoint is not an allowed local endpoint (09.1a4)', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    const source = JSON.stringify({
      providers: {
        ollama: { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'local', models: [] },
        cloud: { baseUrl: 'https://api.example.invalid/v1', apiKey: 'sk-secret', models: [] },
      },
    });
    writeFileSync(join(profile, 'models.json'), source);
    prepareRuntimeAgentDir(profile, runtime, {
      allowedEndpoints: ['http://host.docker.internal:11434/v1'],
    });
    const adapted = JSON.parse(readFileSync(join(runtime, 'models.json'), 'utf8')) as {
      providers: Record<string, Record<string, unknown>>;
    };
    expect(adapted.providers['ollama']).toMatchObject({
      baseUrl: 'http://host.docker.internal:11434/v1',
      apiKey: 'local',
    });
    expect(adapted.providers['cloud']?.['apiKey']).toBeUndefined();
    expect(adapted.providers['cloud']?.['baseUrl']).toBe('https://api.example.invalid/v1');
    expect(readFileSync(join(profile, 'models.json'), 'utf8')).toBe(source);
  });

  it('copies the npm package tree and git checkouts into the runtime dir (09.1b)', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    mkdirSync(join(profile, 'npm', 'node_modules', 'pi-memory'), { recursive: true });
    writeFileSync(join(profile, 'npm', 'node_modules', 'pi-memory', 'index.js'), 'memory');
    mkdirSync(join(profile, 'git', 'github.com', 'owner', 'pkg'), { recursive: true });
    writeFileSync(join(profile, 'git', 'github.com', 'owner', 'pkg', 'SKILL.md'), 'skill');
    prepareRuntimeAgentDir(profile, runtime);
    expect(existsSync(join(runtime, 'npm', 'node_modules', 'pi-memory', 'index.js'))).toBe(true);
    expect(existsSync(join(runtime, 'git', 'github.com', 'owner', 'pkg', 'SKILL.md'))).toBe(true);
    // Git checkouts refresh like other trees: a later
    // refresh must replace (not keep) the runtime copy so
    // upstream updates and removals are seen.
    writeFileSync(join(runtime, 'git', 'github.com', 'owner', 'pkg', 'SKILL.md'), 'runtime');
    prepareRuntimeAgentDir(profile, runtime);
    expect(
      readFileSync(join(runtime, 'git', 'github.com', 'owner', 'pkg', 'SKILL.md'), 'utf8'),
    ).toBe('skill');
    rmSync(join(profile, 'git', 'github.com', 'owner', 'pkg'), { recursive: true });
    prepareRuntimeAgentDir(profile, runtime);
    expect(existsSync(join(runtime, 'git', 'github.com', 'owner', 'pkg', 'SKILL.md'))).toBe(false);
  });

  it('preserves explicit compaction overrides over generated budget entries', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-compaction-'));
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        compaction: {
          enabled: true,
          modelOverrides: { 'ollama/big-1': { reserveTokens: 45_000, keepRecentTokens: 12_000 } },
        },
      }),
    );
    writeFileSync(
      join(dir, 'models.json'),
      JSON.stringify({
        providers: {
          ollama: {
            models: [
              { id: 'big-1', contextWindow: 262_144 },
              { id: 'other-1', contextWindow: 262_144 },
            ],
          },
        },
      }),
    );
    expect(applyLocalCompactionBudget(dir)).toBe(true);
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as {
      compaction: { modelOverrides: Record<string, { reserveTokens: number }> };
    };
    expect(settings.compaction.modelOverrides['ollama/big-1']).toEqual({
      reserveTokens: 45_000,
      keepRecentTokens: 12_000,
    });
    // Unconfigured models still get the generated budget entry.
    expect(settings.compaction.modelOverrides['ollama/other-1']).toMatchObject({
      reserveTokens: 262_144 - 32_768,
    });
  });

  it('refresh removes stale resources and config absent from the profile (09.1a1)', async () => {
    const { prepareRuntimeAgentDir } = await import('../src/runtime.js');
    const profile = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    const runtime = join(profile, 'runtime-agent');
    mkdirSync(join(profile, 'skills', 'kept'), { recursive: true });
    writeFileSync(join(profile, 'skills', 'kept', 'SKILL.md'), 'kept');
    writeFileSync(join(profile, 'settings.json'), '{}');
    prepareRuntimeAgentDir(profile, runtime);
    expect(existsSync(join(runtime, 'skills', 'kept', 'SKILL.md'))).toBe(true);
    // Upstream removes the skill and settings.json; refresh must
    // not leave the stale copies behind.
    rmSync(join(profile, 'skills', 'kept'), { recursive: true });
    rmSync(join(profile, 'settings.json'));
    prepareRuntimeAgentDir(profile, runtime);
    expect(existsSync(join(runtime, 'skills', 'kept', 'SKILL.md'))).toBe(false);
    expect(existsSync(join(runtime, 'settings.json'))).toBe(false);
  });
});
