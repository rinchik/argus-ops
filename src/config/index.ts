import { join } from 'node:path';
import { z } from 'zod';
import { ConfigError } from '../core/errors.js';

/**
 * Configuration.
 *
 * Argus Ops is a strictly single-machine deployment: the container talks
 * to Ollama on the host, the dashboard/API are published on a single
 * configured host interface (loopback by default, LAN IP via the
 * Compose-level `ARGUS_API_BIND`), and all persistent state lives under
 * one container volume. Only values that are genuinely operator-specific
 * can be configured, through `ARGUS_*` environment variables:
 *
 *   - Discord: token + allowlists (site-specific ids), prefix, progress.
 *   - Pi: provider/model/thinking choice, the `--tools` allowlist
 *     (a security policy), and explicit resource locations when mounting
 *     host resources read-only (docs/pi-resources.md).
 *   - API: optional bearer token (defense in depth on loopback).
 *   - Logging: level only.
 *
 * Everything else is a constant or derived at runtime, not a variable:
 * container paths under {@link DATA_ROOT}, the API bind (`0.0.0.0:8090`
 * inside the container; host exposure is loopback via Compose), the
 * single-Pi concurrency/TTL/timeout values, the `pi` executable, the
 * Ollama URL (derived from the agent dir's `models.json`), the appended
 * instructions file (derived from the agent dir), stdout-only logging,
 * and secret redaction (always on). Setting a removed variable has no
 * effect — see docs/configuration.md and ADR-0017.
 */

export const DATA_ROOT = '/var/lib/argus';
export const PI_WORKDIR = join(DATA_ROOT, 'workspace');
export const PI_AGENT_DIR = join(DATA_ROOT, 'pi-config');
export const DB_PATH = join(DATA_ROOT, 'argus.db');
export const MEDIA_DIR = join(DATA_ROOT, 'media');
export const API_HOST = '0.0.0.0';
export const API_PORT = 8090;
export const PI_TIMEOUT_MS = 900_000;
export const PI_SHUTDOWN_TIMEOUT_MS = 10_000;
export const SESSION_IDLE_TTL_MS = 1_800_000;
export const TASK_CONCURRENCY = 1;

/**
 * Default Pi tool allowlist. `bash` enables command execution *inside
 * the container only* (non-root, `cap_drop: ALL`, no host mounts except
 * the read-only documentation workspace); `edit`/`write` stay excluded
 * so the agent cannot mutate files. Operators may remove `bash` to
 * return to read-only inspection. See ADR-0021.
 */
export const DEFAULT_PI_TOOLS = ['read', 'grep', 'find', 'ls', 'bash'] as const;

/** Container path of the read-only host documentation mount (compose). */
export const HOST_WORKSPACE_PATH = '/host-workspace';

const TOOL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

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
});

const boolFromEnv = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const PiEnvSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().trim().optional(),
  thinking: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  // Explicit Pi resource locations. Each extra directory is passed to Pi
  // with the matching CLI flag (--skill / --extension / --prompt-template)
  // at spawn time and inventoried read-only by GET /v1/resources. Package
  // directories are passed as --extension (Pi package discovery). See
  // docs/pi-resources.md. The host Pi config is never referenced here.
  extraSkillDirs: csvList,
  extraExtensionDirs: csvList,
  extraPromptDirs: csvList,
  extraPackageDirs: csvList,
  extensions: csvList,
  skills: csvList,
  promptTemplates: csvList,
  noExtensions: boolFromEnv,
  noSkills: boolFromEnv,
  noPromptTemplates: boolFromEnv,
  tools: z
    .string()
    .trim()
    .default(DEFAULT_PI_TOOLS.join(','))
    .transform((value) =>
      // De-duplicate, preserving first occurrence. Extension tool names
      // are not enumerated here: --tools is the boundary, and Pi only
      // enables a name it actually registers.
      [
        ...new Set(
          value
            .split(',')
            .map((item) => item.trim())
            .filter((item) => item.length > 0),
        ),
      ],
    )
    .refine(
      (tools) => tools.every((tool) => TOOL_NAME_PATTERN.test(tool)),
      'ARGUS_PI_TOOLS entries must be single tool names (letters, digits, "-" or "_")',
    ),
  // Local provider allowlists (task 04.3): exact endpoint origins
  // and model ids permitted for inference. Empty lists mean no
  // provider is allowlisted at the control plane; the worker
  // enforces its own WORKER_PROVIDER_* lists.
  allowedEndpoints: csvList,
  allowedModels: csvList,
  // Fixed constants (not read from the environment); the number type
  // keeps the PiClient test fixture free to use shorter timeouts.
  timeoutMs: z.number().int().positive().default(PI_TIMEOUT_MS),
  shutdownTimeoutMs: z.number().int().positive().default(PI_SHUTDOWN_TIMEOUT_MS),
});

const ApiEnvSchema = z.object({
  token: z.string().trim().optional(),
  // Extra Host-header values (e.g. the LAN IP) accepted by the
  // DNS-rebinding guard, in addition to loopback names. Required
  // whenever the Compose publish binds a non-loopback address.
  allowedHosts: csvList,
});

/**
 * Web authentication (task 02.1). `legacy` is the 1.x mode:
 * loopback + optional API bearer token, no browser login. `v2`
 * is fail-closed: a dedicated session secret and a DB-stored
 * scrypt owner credential are required; the API bearer token
 * is never a fallback for v2 browser auth.
 */
const AuthEnvSchema = z.object({
  mode: z.enum(['legacy', 'v2']).default('legacy'),
  sessionSecret: z.string().trim().optional(),
  idleTtlMs: z.number().int().positive().default(1_800_000),
  absoluteTtlMs: z.number().int().positive().default(43_200_000),
});

const LoggingSchema = z.object({
  level: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

/** Internal bridge listener (task 03.3). Disabled by default;
 * enabled only with TLS key/cert material present. */
const BridgeEnvSchema = z.object({
  enabled: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  port: z.number().int().min(1).max(65535).default(8091),
  certFile: z.string().min(1).optional(),
  keyFile: z.string().min(1).optional(),
  caFile: z.string().min(1).optional(),
  identitiesFile: z.string().min(1).optional(),
});

/** Channel-neutral progress lines (Phase 6). */
const NativeSchema = z.object({
  enabled: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  fenceDir: z.string().trim().min(1).default('/var/lib/argus/fence'),
  sessionDir: z.string().trim().min(1).default(join(PI_AGENT_DIR, 'sessions')),
});

const ProgressSchema = z.object({
  enabled: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export type DiscordConfig = z.infer<typeof DiscordSchema>;
export interface PiConfig extends z.infer<typeof PiEnvSchema> {
  /** Constant container workdir (see {@link PI_WORKDIR}). */
  readonly workdir: string;
  /** Constant isolated agent dir (see {@link PI_AGENT_DIR}). */
  readonly agentDir: string;
  /** Derived: `<agentDir>/agent-instructions.md`, used only if present. */
  readonly appendSystemPromptFile?: string;
}
export interface TasksConfig {
  readonly concurrency: typeof TASK_CONCURRENCY;
}
export interface SessionConfig {
  readonly idleTtlMs: typeof SESSION_IDLE_TTL_MS;
}
export interface DbConfig {
  readonly path: string;
}
export interface ApiConfig {
  readonly host: typeof API_HOST;
  readonly port: typeof API_PORT;
  readonly token?: string;
  readonly allowedHosts: readonly string[];
}
export interface AuthConfig {
  readonly mode: 'legacy' | 'v2';
  /** Present only in v2 mode; never the API bearer token. */
  readonly sessionSecret?: string;
  readonly idleTtlMs: number;
  readonly absoluteTtlMs: number;
}
export interface BridgeConfig {
  readonly enabled: boolean;
  readonly port: number;
  readonly certFile?: string;
  readonly keyFile?: string;
  readonly caFile?: string;
  readonly identitiesFile?: string;
}
export interface ProgressConfig {
  /** Channel-neutral: per-tool progress lines (tool name only). */
  readonly enabled: boolean;
}
export interface NativeConfig {
  readonly enabled: boolean;
  readonly fenceDir: string;
  readonly sessionDir: string;
}
export interface LoggingConfig {
  readonly level: z.infer<typeof LoggingSchema>['level'];
  /** Always on; there is no way to disable redaction. */
  readonly redactSecrets: true;
}
export interface AppConfig {
  readonly discord: DiscordConfig;
  readonly pi: PiConfig;
  readonly tasks: TasksConfig;
  readonly session: SessionConfig;
  readonly db: DbConfig;
  readonly api: ApiConfig;
  readonly auth: AuthConfig;
  readonly bridge: BridgeConfig;
  readonly native: NativeConfig;
  readonly progress: ProgressConfig;
  readonly logging: LoggingConfig;
}

/** In-process overrides for tests only; production uses loadConfig(env). */
export interface ConfigOverrides {
  readonly dbPath?: string;
  readonly workdir?: string;
  readonly agentDir?: string;
}

/**
 * Load and validate configuration from an environment-like record.
 * Throws ConfigError with a human-readable summary on any violation.
 */
export function loadConfig(env: NodeJS.ProcessEnv, overrides: ConfigOverrides = {}): AppConfig {
  const parsed = z
    .object({
      discord: DiscordSchema,
      pi: PiEnvSchema,
      api: ApiEnvSchema,
      auth: AuthEnvSchema,
      bridge: BridgeEnvSchema,
      native: NativeSchema,
      progress: ProgressSchema,
      logging: LoggingSchema,
    })
    .safeParse({
      discord: {
        token: emptyToUndefined(env['ARGUS_DISCORD_TOKEN']),
        guildIds: env['ARGUS_DISCORD_GUILD_IDS'],
        channelIds: env['ARGUS_DISCORD_CHANNEL_IDS'],
        userIds: env['ARGUS_DISCORD_USER_IDS'],
        commandPrefix: env['ARGUS_DISCORD_COMMAND_PREFIX'],
      },
      pi: {
        provider: emptyToUndefined(env['ARGUS_PI_PROVIDER']),
        model: emptyToUndefined(env['ARGUS_PI_MODEL']),
        thinking: emptyToUndefined(env['ARGUS_PI_THINKING']),
        extraSkillDirs: env['ARGUS_PI_SKILL_DIRS'],
        extraExtensionDirs: env['ARGUS_PI_EXTENSION_DIRS'],
        extraPromptDirs: env['ARGUS_PI_PROMPT_DIRS'],
        extraPackageDirs: env['ARGUS_PI_PACKAGE_DIRS'],
        extensions: env['ARGUS_PI_EXTENSIONS'],
        skills: env['ARGUS_PI_SKILLS'],
        promptTemplates: env['ARGUS_PI_PROMPT_TEMPLATES'],
        noExtensions: env['ARGUS_PI_NO_EXTENSIONS'],
        noSkills: env['ARGUS_PI_NO_SKILLS'],
        noPromptTemplates: env['ARGUS_PI_NO_PROMPT_TEMPLATES'],
        tools: env['ARGUS_PI_TOOLS'],
        allowedEndpoints: env['ARGUS_PI_ALLOWED_ENDPOINTS'],
        allowedModels: env['ARGUS_PI_ALLOWED_MODELS'],
      },
      api: {
        token: emptyToUndefined(env['ARGUS_API_TOKEN']),
        allowedHosts: env['ARGUS_API_ALLOWED_HOSTS'],
      },
      auth: {
        mode: emptyToUndefined(env['ARGUS_AUTH_MODE']),
        sessionSecret: emptyToUndefined(env['ARGUS_WEB_SESSION_SECRET']),
      },
      native: {
        enabled: env['ARGUS_NATIVE_MODE'],
        fenceDir: emptyToUndefined(env['ARGUS_FENCE_DIR']) ?? '/var/lib/argus/fence',
      },
      bridge: {
        enabled: env['ARGUS_BRIDGE_ENABLED'],
        certFile: emptyToUndefined(env['ARGUS_BRIDGE_CERT_FILE']),
        keyFile: emptyToUndefined(env['ARGUS_BRIDGE_KEY_FILE']),
        caFile: emptyToUndefined(env['ARGUS_BRIDGE_CA_FILE']),
        identitiesFile: emptyToUndefined(env['ARGUS_BRIDGE_IDENTITIES_FILE']),
      },
      // ARGUS_PROGRESS is channel-neutral (Phase 6); ARGUS_DISCORD_PROGRESS
      // is accepted as a deprecated alias.
      progress: { enabled: env['ARGUS_PROGRESS'] ?? env['ARGUS_DISCORD_PROGRESS'] },
      logging: {
        level: env['ARGUS_LOG_LEVEL'],
      },
    });

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return `${path}: ${issue.message}`;
    });
    throw new ConfigError(`invalid configuration:\n  - ${issues.join('\n  - ')}`);
  }

  const agentDir = overrides.agentDir ?? PI_AGENT_DIR;
  const config: AppConfig = {
    discord: parsed.data.discord,
    pi: {
      ...parsed.data.pi,
      workdir: overrides.workdir ?? PI_WORKDIR,
      agentDir,
      appendSystemPromptFile: join(agentDir, 'agent-instructions.md'),
    },
    tasks: { concurrency: TASK_CONCURRENCY },
    session: { idleTtlMs: SESSION_IDLE_TTL_MS },
    db: { path: overrides.dbPath ?? DB_PATH },
    api: {
      host: API_HOST,
      port: API_PORT,
      token: parsed.data.api.token,
      allowedHosts: parsed.data.api.allowedHosts,
    },
    auth: {
      mode: parsed.data.auth.mode,
      sessionSecret: parsed.data.auth.sessionSecret,
      idleTtlMs: parsed.data.auth.idleTtlMs,
      absoluteTtlMs: parsed.data.auth.absoluteTtlMs,
    },
    native: {
      enabled: parsed.data.native.enabled,
      fenceDir: parsed.data.native.fenceDir,
      sessionDir: parsed.data.native.sessionDir,
    },
    bridge: {
      enabled: parsed.data.bridge.enabled,
      port: parsed.data.bridge.port,
      certFile: parsed.data.bridge.certFile,
      keyFile: parsed.data.bridge.keyFile,
      caFile: parsed.data.bridge.caFile,
      identitiesFile: parsed.data.bridge.identitiesFile,
    },
    progress: { enabled: parsed.data.progress.enabled },
    logging: { level: parsed.data.logging.level, redactSecrets: true },
  };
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
  // The bridge listener requires TLS key/cert material when enabled.
  if (config.bridge.enabled && (!config.bridge.certFile || !config.bridge.keyFile)) {
    throw new ConfigError(
      'ARGUS_BRIDGE_CERT_FILE and ARGUS_BRIDGE_KEY_FILE are required when ARGUS_BRIDGE_ENABLED=true',
    );
  }
  if (config.native.enabled && !config.bridge.enabled) {
    throw new ConfigError('ARGUS_BRIDGE_ENABLED=true is required when ARGUS_NATIVE_MODE=true');
  }
  if (config.pi.tools.length === 0) {
    throw new ConfigError('ARGUS_PI_TOOLS must contain at least one tool name');
  }
  // v2 web auth is fail-closed: a dedicated, sufficiently long
  // session secret is mandatory and must not be the API token.
  if (config.auth.mode === 'v2') {
    if (!config.auth.sessionSecret) {
      throw new ConfigError('ARGUS_WEB_SESSION_SECRET is required when ARGUS_AUTH_MODE=v2');
    }
    if (config.auth.sessionSecret.length < 32) {
      throw new ConfigError('ARGUS_WEB_SESSION_SECRET must be at least 32 characters');
    }
    if (config.api.token && config.auth.sessionSecret === config.api.token) {
      throw new ConfigError('ARGUS_WEB_SESSION_SECRET must differ from ARGUS_API_TOKEN');
    }
    if (config.auth.absoluteTtlMs < config.auth.idleTtlMs) {
      throw new ConfigError('auth absolute TTL must be >= idle TTL');
    }
  }
}

function emptyToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
