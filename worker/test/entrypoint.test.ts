import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('production entry point', () => {
  it('refuses enabled startup without TLS material', async () => {
    vi.stubEnv('WORKER_ENABLED', 'true');
    await expect(import('../src/main.js')).rejects.toThrow(/TLS material/);
  });

  it('stays disabled by default', async () => {
    await expect(import('../src/main.js')).resolves.toBeDefined();
  });
});
