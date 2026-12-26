import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('production entry point', () => {
  it('refuses to enable an incomplete execution path', async () => {
    // The isolated test container receives fake control-plane credentials.
    vi.stubEnv('ARGUS_API_TOKEN', undefined);
    vi.stubEnv('ARGUS_DISCORD_TOKEN', undefined);
    vi.stubEnv('RELAY_ENABLED', 'true');
    await expect(import('../src/main.js')).rejects.toThrow(
      /Pi relay runtime integration incomplete/,
    );
  });
});
