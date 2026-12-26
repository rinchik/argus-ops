import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('production entry point', () => {
  it('refuses to enable an incomplete execution path', async () => {
    vi.stubEnv('WORKER_ENABLED', 'true');
    await expect(import('../src/main.js')).rejects.toThrow(
      /Pi worker runtime integration incomplete/,
    );
  });
});
