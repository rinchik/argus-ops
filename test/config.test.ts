import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/index.js';
import { ConfigError } from '../src/core/errors.js';

const minimalEnv: NodeJS.ProcessEnv = {};

describe('loadConfig', () => {
  it('applies sensible defaults with an empty environment', () => {
    const config = loadConfig(minimalEnv);
    expect(config.pi.bin).toBe('pi');
    expect(config.pi.tools).toEqual(['read', 'grep', 'find', 'ls']);
    expect(config.pi.workdir).toBe('/var/lib/argus/workspace');
    expect(config.pi.agentDir).toBe('/var/lib/argus/pi-config');
    expect(config.pi.timeoutMs).toBe(900_000);
    expect(config.tasks.concurrency).toBe(1);
    expect(config.session.idleTtlMs).toBe(1_800_000);
    expect(config.db.path).toBe('/var/lib/argus/argus.db');
    expect(config.api.host).toBe('127.0.0.1');
    expect(config.api.port).toBe(8090);
    expect(config.logging.level).toBe('info');
    expect(config.logging.redactSecrets).toBe(true);
    expect(config.discord.commandPrefix).toBe('!');
    expect(config.discord.progress).toBe(false);
    expect(config.discord.token).toBeUndefined();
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

  it('coerces numeric settings', () => {
    expect(loadConfig({ ARGUS_TASK_CONCURRENCY: '3' }).tasks.concurrency).toBe(3);
    expect(loadConfig({ ARGUS_SESSION_IDLE_TTL_MS: '60000' }).session.idleTtlMs).toBe(60_000);
  });

  it('rejects out-of-range concurrency', () => {
    expect(() => loadConfig({ ARGUS_TASK_CONCURRENCY: '0' })).toThrow(ConfigError);
    expect(() => loadConfig({ ARGUS_TASK_CONCURRENCY: '99' })).toThrow(ConfigError);
    expect(() => loadConfig({ ARGUS_TASK_CONCURRENCY: 'abc' })).toThrow(ConfigError);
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
    expect(config.discord.progress).toBe(true);
  });

  it('allows discord to be disabled without allowlists', () => {
    expect(() => loadConfig({})).not.toThrow();
  });

  it('rejects an empty tool allowlist', () => {
    expect(() => loadConfig({ ARGUS_PI_TOOLS: ' , ' })).toThrow(/ARGUS_PI_TOOLS/);
  });

  it('reports every validation issue in one error', () => {
    try {
      loadConfig({ ARGUS_API_PORT: '0', ARGUS_TASK_CONCURRENCY: '-2', ARGUS_LOG_LEVEL: 'loud' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const message = (err as ConfigError).message;
      expect(message).toContain('api.port');
      expect(message).toContain('tasks.concurrency');
      expect(message).toContain('logging.level');
    }
  });

  it('accepts an explicit pi model and provider without hardcoding', () => {
    const config = loadConfig({ ARGUS_PI_PROVIDER: 'ollama', ARGUS_PI_MODEL: 'some-model:7b' });
    expect(config.pi.provider).toBe('ollama');
    expect(config.pi.model).toBe('some-model:7b');
  });
});
