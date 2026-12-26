import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.js';
import { ConfigError } from '../src/core/errors.js';

let dir: string;
let app: App | null = null;

afterEach(async () => {
  await app?.stop().catch(() => undefined);
  app = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function baseEnv(): NodeJS.ProcessEnv {
  return { ARGUS_LOG_LEVEL: 'fatal' };
}

function baseOverrides() {
  dir = mkdtempSync(join(tmpdir(), 'argus-app-'));
  return { dbPath: join(dir, 'argus.db'), workdir: dir, agentDir: dir };
}

describe('application composition', () => {
  it('composes a working app without starting external processes', async () => {
    app = await createApp(baseEnv(), baseOverrides());
    expect(app.store.ping()).toBe(true);
    expect(app.discord).toBeNull();
    expect(app.pi.isRunning()).toBe(false);

    const health = await app.api.inject({ method: 'GET', url: '/v1/health' });
    expect(health.statusCode).toBe(200);

    // Not ready until the pi process is started.
    const ready = await app.api.inject({ method: 'GET', url: '/v1/ready' });
    expect(ready.statusCode).toBe(503);
    expect((ready.json() as { checks: { pi: string } }).checks.pi).toBe('stopped');
  });

  it('fails fast on invalid configuration', async () => {
    await expect(
      createApp({ ...baseEnv(), ARGUS_LOG_LEVEL: 'nope' }, baseOverrides()),
    ).rejects.toThrow(ConfigError);
  });

  it('rejects an incomplete native pilot before opening the database', async () => {
    const overrides = baseOverrides();
    await expect(
      createApp(
        {
          ...baseEnv(),
          ARGUS_BRIDGE_ENABLED: 'true',
          ARGUS_BRIDGE_CERT_FILE: '/synthetic/bridge.crt',
          ARGUS_BRIDGE_KEY_FILE: '/synthetic/bridge.key',
        },
        overrides,
      ),
    ).rejects.toThrow(/Native Pi runtime integration incomplete/);
    expect(existsSync(overrides.dbPath)).toBe(false);
  });

  it('stops cleanly when nothing was started', async () => {
    app = await createApp(baseEnv(), baseOverrides());
    await expect(app.stop()).resolves.toBeUndefined();
    app = null;
  });

  it('applies migrations to a fresh database file and is idempotent across restarts', async () => {
    const env = baseEnv();
    const overrides = baseOverrides();
    app = await createApp(env, overrides);
    expect(app.store.ping()).toBe(true);
    await app.stop();
    app = null;
    // Restarting over the same database file must not fail or re-apply.
    app = await createApp(env, overrides);
    expect(app.store.ping()).toBe(true);
  });
});
