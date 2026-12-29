import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { createApiServer } from '../src/api/server.js';

/**
 * Ingress and secret-hygiene invariants (task 02.4, V04–V06).
 * Static checks over the deployment files plus live header
 * assertions on the API. These fail if a future edit reintroduces
 * a wildcard publish, a host profile mount, or a secret in the
 * build context.
 */

function read(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('ingress hygiene (02.4)', () => {
  it('publishes only on a single configured interface, never 0.0.0.0', () => {
    const compose = read('compose.yaml');
    expect(compose).toContain('${ARGUS_API_BIND:-127.0.0.1}:${ARGUS_API_HOST_PORT:-8090}:8090');
    expect(compose).not.toMatch(/^\s*-\s*['"]?0\.0\.0\.0:/m);
    expect(compose).not.toContain('network_mode: host');
    expect(compose).not.toContain('privileged: true');
  });

  it('never mounts the Docker socket, host home, or the host Pi profile', () => {
    const compose = read('compose.yaml');
    expect(compose).not.toContain('docker.sock');
    expect(compose).not.toMatch(/\/Users\//);
    expect(compose).not.toMatch(/\.pi\/agent/);
    expect(compose).not.toContain('~/.pi');
    expect(compose).toContain('cap_drop');
    expect(compose).toContain('no-new-privileges:true');
  });

  it('excludes secrets and runtime data from the build context and git', () => {
    const dockerignore = read('.dockerignore');
    const gitignore = read('.gitignore');
    for (const pattern of ['.env', '*.db', '*.pem', '*.key']) {
      expect(dockerignore, `.dockerignore ${pattern}`).toContain(pattern);
      expect(gitignore, `.gitignore ${pattern}`).toContain(pattern);
    }
    expect(dockerignore).toContain('!.env.example');
    expect(gitignore).toContain('!.env.example');
    const dockerfile = read('Dockerfile');
    expect(dockerfile).not.toMatch(/COPY\s+\.env/);
    expect(dockerfile).not.toMatch(/COPY\s+.*\.env\b/);
  });

  it('emits CSP, X-Frame-Options, and nosniff on API responses', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'argus-hygiene-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    const store = new Store(db, fts5);
    const app: FastifyInstance = await createApiServer({
      store,
      metrics: new MetricsRegistry(),
      logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
      serviceStatus: () => ({ database: 'ok', pi: 'running' }),
      startedAtMs: Date.now(),
    });
    try {
      const res = await app.inject({ method: 'GET', url: '/v1/health' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      // No CORS headers: same-origin only.
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await app.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
