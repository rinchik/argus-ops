import { z } from 'zod';
import { ConfigError } from '../core/errors.js';

/**
 * Configuration schema and loader.
 *
 * Everything is configured through environment variables (ARGUS_*). The
 * loader validates eagerly at startup and fails closed: an invalid or
 * incomplete configuration aborts the process instead of running degraded.
 */

const csvList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

const DiscordSchema = z.object({
  token: z.string().optional(),
  guildIds: csvList,
  channelIds: csvList,
  userIds: csvList,
  commandPrefix: z.string().trim().min(1).max(4).default('!'),
  progress: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

const PiSchema = z.object({
  bin: z.string().trim().min(1).default('pi'),
  provider: z.string().trim().optional(),
  model: z.string().trim().optional(),
  thinking: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  workdir: z.string().trim().min(1).default('/var/lib/argus/workspace'),
  agentDir: z.string().trim().min(1).default('/var/lib/argus/pi-config'),
  tools: z
    .string()
    .trim()
    .default('read,grep,find,ls')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  appendSystemPromptFile: z.string().trim().optional(),
  timeoutMs: z.coerce.number().int().positive().default(900_000),
  shutdownTimeoutMs: z.coerce.number().int().positive().default(10_000),
});

const TasksSchema = z.object({
  concurrency: z.coerce.number().int().min(1).max(16).default(1),
});

const SessionSchema = z.object({
  idleTtlMs: z.coerce.number().int().positive().default(1_800_000),
});

const DbSchema = z.object({
  path: z.string().trim().min(1).default('/var/lib/argus/argus.db'),
});

const ApiSchema = z.object({
  host: z.string().trim().min(1).default('127.0.0.1'),
  port: z.coerce.number().int().min(1).max(65_535).default(8090),
  token: z.string().trim().optional(),
});

const LoggingSchema = z.object({
  level: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  filePath: z.string().trim().optional(),
  redactSecrets: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

const ConfigSchema = z.object({
  discord: DiscordSchema,
  pi: PiSchema,
  tasks: TasksSchema,
  session: SessionSchema,
  db: DbSchema,
  api: ApiSchema,
  logging: LoggingSchema,
});

export type DiscordConfig = z.infer<typeof DiscordSchema>;
export type PiConfig = z.infer<typeof PiSchema>;
export type TasksConfig = z.infer<typeof TasksSchema>;
export type SessionConfig = z.infer<typeof SessionSchema>;
export type DbConfig = z.infer<typeof DbSchema>;
export type ApiConfig = z.infer<typeof ApiSchema>;
export type LoggingConfig = z.infer<typeof LoggingSchema>;
export type AppConfig = z.infer<typeof ConfigSchema>;

/**
 * Load and validate configuration from an environment-like record.
 * Throws ConfigError with a human-readable summary on any violation.
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = ConfigSchema.safeParse({
    discord: {
      token: emptyToUndefined(env['ARGUS_DISCORD_TOKEN']),
      guildIds: env['ARGUS_DISCORD_GUILD_IDS'],
      channelIds: env['ARGUS_DISCORD_CHANNEL_IDS'],
      userIds: env['ARGUS_DISCORD_USER_IDS'],
      commandPrefix: env['ARGUS_DISCORD_COMMAND_PREFIX'],
      progress: env['ARGUS_DISCORD_PROGRESS'],
    },
    pi: {
      bin: env['ARGUS_PI_BIN'],
      provider: emptyToUndefined(env['ARGUS_PI_PROVIDER']),
      model: emptyToUndefined(env['ARGUS_PI_MODEL']),
      thinking: emptyToUndefined(env['ARGUS_PI_THINKING']),
      workdir: env['ARGUS_PI_WORKDIR'],
      agentDir: env['ARGUS_PI_AGENT_DIR'],
      tools: env['ARGUS_PI_TOOLS'],
      appendSystemPromptFile: emptyToUndefined(env['ARGUS_PI_APPEND_SYSTEM_PROMPT_FILE']),
      timeoutMs: env['ARGUS_PI_TIMEOUT_MS'],
      shutdownTimeoutMs: env['ARGUS_PI_SHUTDOWN_TIMEOUT_MS'],
    },
    tasks: { concurrency: env['ARGUS_TASK_CONCURRENCY'] },
    session: { idleTtlMs: env['ARGUS_SESSION_IDLE_TTL_MS'] },
    db: { path: env['ARGUS_DB_PATH'] },
    api: {
      host: env['ARGUS_API_HOST'],
      port: env['ARGUS_API_PORT'],
      token: emptyToUndefined(env['ARGUS_API_TOKEN']),
    },
    logging: {
      level: env['ARGUS_LOG_LEVEL'],
      filePath: emptyToUndefined(env['ARGUS_LOG_FILE']),
      redactSecrets: env['ARGUS_REDACT_SECRETS'],
    },
  });

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return `${path}: ${issue.message}`;
    });
    throw new ConfigError(`invalid configuration:\n  - ${issues.join('\n  - ')}`);
  }

  const config = parsed.data;
  validateCrossField(config);
  return config;
}

/** Rules that cannot be expressed in a single field schema. */
function validateCrossField(config: AppConfig): void {
  // Fail-closed: a Discord token with empty allowlists would either deny
  // everything (useless) or, if a later change flipped the default, expose
  // the bot. Require explicit allowlists whenever the adapter is enabled.
  if (config.discord.token) {
    for (const [name, list] of [
      ['ARGUS_DISCORD_GUILD_IDS', config.discord.guildIds],
      ['ARGUS_DISCORD_CHANNEL_IDS', config.discord.channelIds],
      ['ARGUS_DISCORD_USER_IDS', config.discord.userIds],
    ] as const) {
      if (list.length === 0) {
        throw new ConfigError(
          `${name} must contain at least one id when ARGUS_DISCORD_TOKEN is set (deny-by-default authorization)`,
        );
      }
    }
  }
  if (config.pi.tools.length === 0) {
    throw new ConfigError('ARGUS_PI_TOOLS must contain at least one tool name');
  }
}

function emptyToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
