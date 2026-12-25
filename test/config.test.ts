import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/index.js';
import { ConfigError } from '../src/core/errors.js';

const minimalEnv: NodeJS.ProcessEnv = {};

describe('loadConfig', () => {
  it('applies constants and defaults with an empty environment', () => {
    const config = loadConfig(minimalEnv);
    expect(config.pi.tools).toEqual(['read', 'grep', 'find', 'ls', 'bash']);
    // Fixed container layout: paths are constants, not variables.
    expect(config.pi.workdir).toBe('/var/lib/argus/workspace');
    expect(config.pi.agentDir).toBe('/var/lib/argus/pi-config');
    expect(config.pi.appendSystemPromptFile).toBe('/var/lib/argus/pi-config/agent-instructions.md');
    expect(config.db.path).toBe('/var/lib/argus/argus.db');
    // In-container bind is fixed; host exposure is via Compose
    // (loopback by default, one configured interface IP when set).
    expect(config.api.host).toBe('0.0.0.0');
    expect(config.api.port).toBe(8090);
    expect(config.api.allowedHosts).toEqual([]);
    // Single Pi process: concurrency/TTL/timeouts are constants.
    expect(config.tasks.concurrency).toBe(1);
    expect(config.session.idleTtlMs).toBe(1_800_000);
    expect(config.pi.timeoutMs).toBe(900_000);
    expect(config.pi.shutdownTimeoutMs).toBe(10_000);
    expect(config.logging.level).toBe('info');
    expect(config.logging.redactSecrets).toBe(true);
    expect(config.discord.commandPrefix).toBe('!');
    expect(config.progress.enabled).toBe(false);
    expect(config.discord.token).toBeUndefined();
  });

  it('ignores removed variables instead of honouring them', () => {
    const config = loadConfig({
      ARGUS_API_PORT: '1',
      ARGUS_API_HOST: '127.0.0.1',
      ARGUS_TASK_CONCURRENCY: '16',
      ARGUS_SESSION_IDLE_TTL_MS: '1000',
      ARGUS_DB_PATH: '/tmp/elsewhere.db',
      ARGUS_PI_WORKDIR: '/tmp/elsewhere',
      ARGUS_OLLAMA_URL: 'http://example.invalid:11434',
      ARGUS_LOG_LEVEL: 'debug',
    } as NodeJS.ProcessEnv);
    expect(config.api.port).toBe(8090);
    expect(config.api.host).toBe('0.0.0.0');
    expect(config.tasks.concurrency).toBe(1);
    expect(config.session.idleTtlMs).toBe(1_800_000);
    expect(config.db.path).toBe('/var/lib/argus/argus.db');
    expect(config.pi.workdir).toBe('/var/lib/argus/workspace');
    expect(config.logging.level).toBe('debug');
  });

  it('applies in-process overrides for tests', () => {
    const config = loadConfig(
      {},
      { dbPath: '/tmp/test.db', workdir: '/tmp/wd', agentDir: '/tmp/agent' },
    );
    expect(config.db.path).toBe('/tmp/test.db');
    expect(config.pi.workdir).toBe('/tmp/wd');
    expect(config.pi.agentDir).toBe('/tmp/agent');
    expect(config.pi.appendSystemPromptFile).toBe('/tmp/agent/agent-instructions.md');
  });

  it('treats empty-string variables as unset', () => {
    const config = loadConfig({ ARGUS_PI_MODEL: '  ', ARGUS_API_TOKEN: '' });
    expect(config.pi.model).toBeUndefined();
    expect(config.api.token).toBeUndefined();
  });

  it('parses csv allowlists and trims entries', () => {
    const config = loadConfig({
      ARGUS_DISCORD_TOKEN: 'token',
      ARGUS_DISCORD_GUILD_IDS: ' g1 , g2 ',
      ARGUS_DISCORD_CHANNEL_IDS: 'c1',
      ARGUS_DISCORD_USER_IDS: 'u1,u2',
    });
    expect(config.discord.guildIds).toEqual(['g1', 'g2']);
    expect(config.discord.userIds).toEqual(['u1', 'u2']);
  });

  it('parses ARGUS_API_ALLOWED_HOSTS as a trimmed csv (LAN/VPN Host values)', () => {
    const config = loadConfig({
      ARGUS_API_ALLOWED_HOSTS: ' 192.168.0.102 , argus.lan ',
    });
    expect(config.api.allowedHosts).toEqual(['192.168.0.102', 'argus.lan']);
    expect(loadConfig({ ARGUS_API_ALLOWED_HOSTS: '' }).api.allowedHosts).toEqual([]);
  });

  it('rejects an invalid thinking level', () => {
    expect(() => loadConfig({ ARGUS_PI_THINKING: 'ultra' })).toThrow(/thinking/i);
  });

  it('requires allowlists whenever a Discord token is present (fail-closed)', () => {
    expect(() => loadConfig({ ARGUS_DISCORD_TOKEN: 'tok' })).toThrow(/ARGUS_DISCORD_GUILD_IDS/);
    expect(() => loadConfig({ ARGUS_DISCORD_TOKEN: 'tok', ARGUS_DISCORD_GUILD_IDS: 'g' })).toThrow(
      /ARGUS_DISCORD_CHANNEL_IDS/,
    );
    expect(() =>
      loadConfig({
        ARGUS_DISCORD_TOKEN: 'tok',
        ARGUS_DISCORD_GUILD_IDS: 'g',
        ARGUS_DISCORD_CHANNEL_IDS: 'c',
      }),
    ).toThrow(/ARGUS_DISCORD_USER_IDS/);
  });

  it('allows a fully-populated Discord configuration', () => {
    const config = loadConfig({
      ARGUS_DISCORD_TOKEN: 'tok',
      ARGUS_DISCORD_GUILD_IDS: 'g',
      ARGUS_DISCORD_CHANNEL_IDS: 'c',
      ARGUS_DISCORD_USER_IDS: 'u',
      ARGUS_DISCORD_PROGRESS: 'true',
    });
    expect(config.progress.enabled).toBe(true);
  });

  it('honours ARGUS_PROGRESS and prefers it over the deprecated alias', () => {
    expect(loadConfig({ ARGUS_PROGRESS: 'true' }).progress.enabled).toBe(true);
    expect(
      loadConfig({ ARGUS_PROGRESS: 'false', ARGUS_DISCORD_PROGRESS: 'true' }).progress.enabled,
    ).toBe(false);
  });

  it('allows discord to be disabled without allowlists', () => {
    expect(() => loadConfig({})).not.toThrow();
  });

  it('rejects an empty tool allowlist', () => {
    expect(() => loadConfig({ ARGUS_PI_TOOLS: ' , ' })).toThrow(/ARGUS_PI_TOOLS/);
  });

  describe('auth mode (02.1)', () => {
    it('defaults to legacy with no session secret', () => {
      const config = loadConfig({});
      expect(config.auth.mode).toBe('legacy');
      expect(config.auth.sessionSecret).toBeUndefined();
    });

    it('fails closed when v2 has no session secret', () => {
      expect(() => loadConfig({ ARGUS_AUTH_MODE: 'v2' })).toThrow(/ARGUS_WEB_SESSION_SECRET/);
    });

    it('fails closed when the v2 session secret is too short', () => {
      expect(() =>
        loadConfig({ ARGUS_AUTH_MODE: 'v2', ARGUS_WEB_SESSION_SECRET: 'short' }),
      ).toThrow(/at least 32/);
    });

    it('accepts v2 with a dedicated secret distinct from the API token', () => {
      const secret = 's'.repeat(40);
      const config = loadConfig({
        ARGUS_AUTH_MODE: 'v2',
        ARGUS_WEB_SESSION_SECRET: secret,
        ARGUS_API_TOKEN: 'different-token',
      });
      expect(config.auth.mode).toBe('v2');
      expect(config.auth.sessionSecret).toBe(secret);
    });

    it('rejects a session secret identical to the API token', () => {
      const same = 'x'.repeat(40);
      expect(() =>
        loadConfig({
          ARGUS_AUTH_MODE: 'v2',
          ARGUS_WEB_SESSION_SECRET: same,
          ARGUS_API_TOKEN: same,
        }),
      ).toThrow(/differ/);
    });
  });

  describe('bridge (03.3)', () => {
    it('defaults to disabled on port 8091', () => {
      const config = loadConfig({});
      expect(config.bridge.enabled).toBe(false);
      expect(config.bridge.port).toBe(8091);
    });

    it('fails closed when enabled without TLS material', () => {
      expect(() => loadConfig({ ARGUS_BRIDGE_ENABLED: 'true' })).toThrow(/ARGUS_BRIDGE_CERT_FILE/);
    });
  });

  it('parses the tool allowlist, trims, and de-duplicates', () => {
    expect(loadConfig({ ARGUS_PI_TOOLS: ' read, bash ,read,grep ' }).pi.tools).toEqual([
      'read',
      'bash',
      'grep',
    ]);
  });

  it('rejects malformed tool names (shell-shaped tokens)', () => {
    expect(() => loadConfig({ ARGUS_PI_TOOLS: 'read,bash;rm' })).toThrow(/ARGUS_PI_TOOLS/);
    expect(() => loadConfig({ ARGUS_PI_TOOLS: 'read tool' })).toThrow(/ARGUS_PI_TOOLS/);
    expect(() => loadConfig({ ARGUS_PI_TOOLS: 'read,$(id)' })).toThrow(/ARGUS_PI_TOOLS/);
  });

  it('allows an explicit read-only allowlist without bash', () => {
    expect(loadConfig({ ARGUS_PI_TOOLS: 'read,grep,find,ls' }).pi.tools).not.toContain('bash');
  });

  it('reports every validation issue in one error', () => {
    try {
      loadConfig({ ARGUS_LOG_LEVEL: 'loud', ARGUS_PI_THINKING: 'ultra' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const message = (err as ConfigError).message;
      expect(message).toContain('logging.level');
      expect(message).toContain('pi.thinking');
    }
  });

  it('accepts an explicit pi model and provider without hardcoding', () => {
    const config = loadConfig({ ARGUS_PI_PROVIDER: 'ollama', ARGUS_PI_MODEL: 'some-model:7b' });
    expect(config.pi.provider).toBe('ollama');
    expect(config.pi.model).toBe('some-model:7b');
  });
});
