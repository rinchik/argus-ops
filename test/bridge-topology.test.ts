import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Bridge topology invariants (task 03.2a, ADR-0026, V31).
 * Static checks over compose.yaml + the relay/worker configs:
 * separate internal networks, no host publication, no profile
 * mounts, and role separation of identities.
 */

function read(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

function serviceBlock(compose: string, name: string): string {
  const start = compose.indexOf(`  ${name}:`);
  expect(start, `${name} service exists`).toBeGreaterThanOrEqual(0);
  const rest = compose.slice(start);
  const next = rest.slice(2).search(/\n(?:\S| {2}[\w-]+:)/);
  return next === -1 ? rest : rest.slice(0, next + 2);
}

describe('bridge topology (03.2a)', () => {
  const compose = read('compose.yaml');

  it('defines three internal-only networks', () => {
    for (const network of ['bridge', 'execution', 'worker-egress']) {
      expect(compose, network).toContain(`  ${network}:`);
      expect(compose, network).toContain('internal: true');
    }
  });

  it('puts relay on bridge+execution and worker on execution+worker-egress only', () => {
    const relay = serviceBlock(compose, 'pi-relay');
    expect(relay).toContain('networks: [bridge, execution]');
    const worker = serviceBlock(compose, 'pi-worker');
    expect(worker).toContain('networks: [execution, worker-egress]');
    expect(serviceBlock(compose, 'argus')).toContain('networks: [bridge, publish]');
    const native = read('compose.native.yaml');
    expect(serviceBlock(native, 'argus')).toContain('networks: !override [bridge, frontend]');
    for (const file of [compose, native]) {
      for (const name of ['pi-relay', 'pi-worker', 'pi-egress']) {
        expect(serviceBlock(file, name)).not.toMatch(/networks:.*\b(publish|frontend)\b/);
      }
    }
  });

  it('publishes no host port for relay or worker and mounts no profile', () => {
    for (const name of ['pi-relay', 'pi-worker']) {
      const block = serviceBlock(compose, name);
      expect(block, name).not.toContain('ports:');
      expect(block, name).not.toContain('volumes:');
      expect(block, name).toContain('profiles: [bridge]');
    }
    expect(compose).not.toContain('docker.sock');
  });

  it('keeps relay and worker identities separate in config', () => {
    const relayConfig = read('relay/src/config.ts');
    expect(relayConfig).toContain('relay must not receive');
    expect(relayConfig).not.toContain('WORKER_EXECUTION_SERVER_KEY_FILE:');
    const workerConfig = read('worker/src/config.ts');
    expect(workerConfig).not.toContain('RELAY_');
    expect(workerConfig).not.toContain("env['ARGUS_API_TOKEN']");
  });

  it('gives the relay no listening socket', () => {
    const client = read('relay/src/bridge-client.ts');
    expect(client).not.toContain('.listen(');
    expect(client).not.toContain('createServer');
  });
});
