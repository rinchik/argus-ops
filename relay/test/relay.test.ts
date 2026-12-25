import { describe, expect, it } from 'vitest';
import { createBridgeClient } from '../src/bridge-client.js';
import { loadRelayConfig } from '../src/config.js';

describe('relay config (03.2a)', () => {
  it('defaults to disabled with client-only identities', () => {
    const config = loadRelayConfig({} as NodeJS.ProcessEnv);
    expect(config.enabled).toBe(false);
    expect(config.bridgeUrl).toBe('https://argus:8091');
    expect(JSON.stringify(config)).not.toContain('server-key');
  });

  it('rejects profile paths, worker server credentials, and browser secrets', () => {
    for (const key of [
      'WORKER_PI_AGENT_DIR',
      'PI_AGENT_DIR',
      'ARGUS_API_TOKEN',
      'ARGUS_WEB_SESSION_SECRET',
      'WORKER_EXECUTION_SERVER_CERT_FILE',
    ]) {
      expect(() => loadRelayConfig({ [key]: 'leaked' } as NodeJS.ProcessEnv), key).toThrow(
        /relay must not receive/,
      );
    }
  });

  it('requires https for the bridge URL when enabled', () => {
    expect(() =>
      loadRelayConfig({
        RELAY_ENABLED: 'true',
        RELAY_BRIDGE_URL: 'http://argus:8091',
      } as NodeJS.ProcessEnv),
    ).toThrow(/https/);
    expect(loadRelayConfig({ RELAY_ENABLED: 'true' } as NodeJS.ProcessEnv).enabled).toBe(true);
  });
});

describe('bridge client (03.2a)', () => {
  it('never listens and reports transport as not implemented', () => {
    const client = createBridgeClient(loadRelayConfig({} as NodeJS.ProcessEnv));
    expect('listen' in client).toBe(false);
    expect(client.connect()).toEqual({
      connected: false,
      reason: 'mTLS bridge transport not implemented (03.3)',
    });
  });
});
