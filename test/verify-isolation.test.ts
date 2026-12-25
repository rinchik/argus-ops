import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function parseEnv(text: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    expect(index).toBeGreaterThan(0);
    entries[trimmed.slice(0, index)] = trimmed.slice(index + 1);
  }
  return entries;
}

describe('00.0 isolated test/dev inputs', () => {
  it('keeps production Compose free of test/dev services', () => {
    const compose = read('compose.yaml');
    expect(compose).toContain('  argus:');
    expect(compose).not.toContain('profiles: [test]');
    expect(compose).not.toContain('profiles: [dev]');
    expect(compose).not.toContain('ARGUS_TEST_SOURCE_DIR');
    expect(compose).toContain('path: .env');
  });

  it('requires the staged source directory for test/dev and forbids real inputs', () => {
    const testCompose = read('compose.test.yaml');
    expect(testCompose).toContain('name: argus-ops-test');
    expect(testCompose).toContain('${ARGUS_TEST_SOURCE_DIR:?ARGUS_TEST_SOURCE_DIR is required}');
    expect(testCompose).toContain('path: docker/test.env');
    expect(testCompose).not.toContain('path: .env');
    expect(testCompose).not.toContain('docker.sock');
    expect(testCompose).not.toContain('/Volumes/');
    expect(testCompose).not.toContain('HOST_WORKSPACE');
    expect(testCompose).toContain('image: argus-ops-test:isolated');
    expect(testCompose).not.toContain('argus-ops-dev:latest');
    // The test service (first service) mounts no workspace at all; only
    // the dev service mounts the synthetic fixture.
    const testSection = testCompose.slice(
      testCompose.indexOf('  test:'),
      testCompose.indexOf('  dev:'),
    );
    expect(testSection).not.toContain('/host-workspace');
    expect(testCompose).toContain(
      '${ARGUS_TEST_SOURCE_DIR:?ARGUS_TEST_SOURCE_DIR is required}/docker/test-workspace:/host-workspace:ro',
    );
    expect(testCompose).toContain("ARGUS_INTEGRATION_TESTS: '0'");
  });

  it('ships only synthetic values in docker/test.env', () => {
    const env = parseEnv(read('docker/test.env'));
    expect(env['ARGUS_API_TOKEN']).toBe('test-fake-api-token-not-real');
    expect(env['ARGUS_DISCORD_TOKEN']).toBe('test-fake-discord-token-not-real');
    expect(env['ARGUS_INTEGRATION_TESTS']).toBe('0');
    expect(env['ARGUS_API_BIND']).toBe('127.0.0.1');
    expect(env['HOST_WORKSPACE']).toBeUndefined();
  });

  it('stages, cleans the environment, and pre-flights before running', () => {
    const verify = read('scripts/verify.sh');
    expect(verify).toContain('--no-deps');
    expect(verify).toContain('--profile test');
    expect(verify).toContain('-p argus-ops-test');
    expect(verify).toContain('ARGUS_STAGE_DIR');
    expect(verify).toContain('check-isolation.sh');
    expect(verify).toContain('trap argus_cleanup_stage EXIT');
    expect(verify).not.toContain('eval');

    const lib = read('scripts/lib-stage.sh');
    expect(lib).toContain('ls-files -z --cached --others --exclude-standard');
    expect(lib).toContain('COMPOSE_FILE=$ARGUS_STAGE_DIR/compose.test.yaml');
    expect(lib).toContain("ARGUS_* | HOST_WORKSPACE | COMPOSE_* | DOCKER_*)");
    expect(lib).toContain('path: .env');
    expect(lib).toContain('docker.sock');
    expect(lib).toContain('argus_is_rejected_path');

    const dev = read('scripts/dev.sh');
    expect(dev).toContain('-p argus-ops-test-dev');
    expect(dev).toContain('--service-ports dev');
  });

  it('checks the running container for leaked real inputs', () => {
    const check = read('scripts/check-isolation.sh');
    expect(check).toContain('ARGUS_INTEGRATION_TESTS');
    expect(check).toContain('/var/run/docker.sock');
    expect(check).toContain('test-fake-api-token-not-real');
    expect(check).toContain('/host-workspace');
  });

  it('excludes databases, keys, and quarantine from the build context', () => {
    const ignore = read('.dockerignore');
    for (const pattern of ['*.db-wal', '**/*.sqlite', '*.pem', '*.key', 'quarantine']) {
      expect(ignore).toContain(pattern);
    }
  });
});
