import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.js';
import { generateSelfSignedIdentity } from '../src/bridge/certs.js';

let dir: string;
let app: App | null = null;

afterEach(async () => {
  await app?.stop().catch(() => undefined);
  app = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('native composition (04.9d)', () => {
  it('wires the native engine, disables legacy Pi/Discord, and serves runner status', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-native-app-'));
    const identity = generateSelfSignedIdentity('native-bridge-server');
    const certFile = join(dir, 'bridge.crt');
    const keyFile = join(dir, 'bridge.key');
    writeFileSync(certFile, identity.certPem);
    writeFileSync(keyFile, identity.keyPem);
    app = await createApp(
      {
        ARGUS_LOG_LEVEL: 'fatal',
        ARGUS_NATIVE_MODE: 'true',
        ARGUS_BRIDGE_ENABLED: 'true',
        ARGUS_BRIDGE_PORT: '18091',
        ARGUS_BRIDGE_CERT_FILE: certFile,
        ARGUS_BRIDGE_KEY_FILE: keyFile,
        ARGUS_FENCE_DIR: join(dir, 'fence'),
        // A Discord token must be ignored in native mode.
        ARGUS_DISCORD_TOKEN: 'fake-token-not-real',
        ARGUS_DISCORD_GUILD_IDS: 'g1',
        ARGUS_DISCORD_CHANNEL_IDS: 'c1',
        ARGUS_DISCORD_USER_IDS: 'u1',
      },
      { dbPath: join(dir, 'argus.db'), workdir: dir, agentDir: dir },
    );
    expect(app.nativeEngine).not.toBeNull();
    expect(app.discord).toBeNull();
    // Legacy history remains readable.
    expect(app.store.ping()).toBe(true);
    const status = await app.api.inject({ method: 'GET', url: '/v1/runner/status' });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({ connected: false, synthetic: false });
    // A fresh relay heartbeat reports the relay as connected (04.9e2).
    app.store.recordBridgeHeartbeat('worker-1', 1);
    const live = await app.api.inject({ method: 'GET', url: '/v1/runner/status' });
    expect(live.json()).toEqual({ connected: true, synthetic: false });
    const profile = await app.api.inject({ method: 'GET', url: '/v1/pi-profile' });
    expect(profile.statusCode).toBe(200);
    expect((profile.json() as { state: string }).state).toBe('released');
    // Native dispatch without ownership is rejected, not legacy-executed.
    await expect(app.nativeEngine!.prompt('hello')).rejects.toThrow(/not owned by the browser/);
    await app.start();
    await app.stop();
    app = null;
  });
});
