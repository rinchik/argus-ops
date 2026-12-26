import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('production entry point', () => {
  it('refuses enabled startup when TLS identities are missing', async () => {
    vi.stubEnv('ARGUS_API_TOKEN', undefined);
    vi.stubEnv('ARGUS_DISCORD_TOKEN', undefined);
    vi.stubEnv('RELAY_ENABLED', 'true');
    await expect(import('../src/main.js')).rejects.toThrow(/TLS identities are missing/);
  });

  it('stays disabled by default', async () => {
    vi.stubEnv('ARGUS_API_TOKEN', undefined);
    vi.stubEnv('ARGUS_DISCORD_TOKEN', undefined);
    await expect(import('../src/main.js')).resolves.toBeDefined();
  });
});
