# Configuration reference

All configuration is provided through `ARGUS_*` environment variables. The
loader (`src/config/index.ts`) validates everything eagerly at startup with a
zod schema and **fails closed**: any invalid or incomplete value aborts the
process with a message listing every offending field. There is no degraded
mode. See [ADR-0013](decisions/ADR-0013-eager-fail-closed-config.md).

In Docker deployments, variables come from (highest precedence first):

1. `environment:` entries in `compose.yaml`
2. the `.env` file next to `compose.yaml` (optional; see `.env.example`)
3. `ENV` defaults baked into the image (`Dockerfile`)

Copy `.env.example` to `.env` and adjust. Never commit `.env`.

## Discord

| Variable                       | Default   | Description                                                                                                                                               |
| ------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_DISCORD_TOKEN`          | _(unset)_ | Bot token. **Enables** the Discord adapter; without it the adapter stays disabled (warning logged) and the rest of the app still runs. Treat as a secret. |
| `ARGUS_DISCORD_GUILD_IDS`      | _(empty)_ | Comma-separated guild ids. Required non-empty when a token is set. `*` allows all guilds.                                                                 |
| `ARGUS_DISCORD_CHANNEL_IDS`    | _(empty)_ | Comma-separated channel ids. Required non-empty when a token is set. `*` allows all channels (not recommended).                                           |
| `ARGUS_DISCORD_USER_IDS`       | _(empty)_ | Comma-separated user ids. Required non-empty when a token is set. `*` allows all users (not recommended).                                                 |
| `ARGUS_DISCORD_COMMAND_PREFIX` | `!`       | Prefix for control commands (1–4 chars).                                                                                                                  |
| `ARGUS_DISCORD_PROGRESS`       | `false`   | `true` sends per-tool progress lines (tool name only, never arguments/results).                                                                           |

**Authorization is deny-by-default**: a message is processed only when the
author is not a bot, and guild, channel, and user all pass their allowlists.
DMs are denied. Denied messages are logged at debug level and the bot stays
silent ([ADR-0008](decisions/ADR-0008-discord-fail-closed-authz.md)).

Validation rule: if `ARGUS_DISCORD_TOKEN` is set, all three allowlists must
contain at least one entry or startup aborts.

## Pi agent engine

| Variable                             | Default                                            | Description                                                                                                                                                                                     |
| ------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_PI_BIN`                       | `pi`                                               | Executable path (resolved from PATH inside the container).                                                                                                                                      |
| `ARGUS_PI_PROVIDER`                  | _(unset; image sets `ollama`)_                     | Provider passed to `pi --provider`.                                                                                                                                                             |
| `ARGUS_PI_MODEL`                     | _(unset; image sets `muse-glimmer-1.5:30b-nvfp4`)_ | Model pattern (`provider/id[:thinking]`). The image value is a configurable default, not a hardcoded dependency.                                                                                |
| `ARGUS_PI_THINKING`                  | _(unset)_                                          | `off` \| `minimal` \| `low` \| `medium` \| `high` \| `xhigh` \| `max`.                                                                                                                          |
| `ARGUS_PI_WORKDIR`                   | `/var/lib/argus/workspace`                         | Agent working directory (the Pi child spawns with this cwd). Created if missing.                                                                                                                |
| `ARGUS_PI_AGENT_DIR`                 | `/var/lib/argus/pi-config`                         | Isolated Pi agent directory (models.json, skills, instructions). Must NOT point at the host Pi config.                                                                                          |
| `ARGUS_PI_TOOLS`                     | `read,grep,find,ls`                                | Comma-separated tool allowlist passed to `pi --tools`. Must contain at least one entry. Read-only by default; expanding it is a deliberate operator decision ([docs/security.md](security.md)). |
| `ARGUS_PI_APPEND_SYSTEM_PROMPT_FILE` | _(unset; image sets the instructions file)_        | File appended to the agent system prompt.                                                                                                                                                       |
| `ARGUS_PI_TIMEOUT_MS`                | `900000` (15 min)                                  | Per-execution timeout waiting for `agent_settled`.                                                                                                                                              |
| `ARGUS_PI_SHUTDOWN_TIMEOUT_MS`       | `10000`                                            | Escalation window for graceful Pi shutdown (stdin → SIGTERM → SIGKILL).                                                                                                                         |

## Task queue and sessions

| Variable                    | Default            | Description                                                                                                                                                                                                |
| --------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_TASK_CONCURRENCY`    | `1`                | Queue concurrency (1–16). The baseline runs one Pi process, so executions are serialized regardless; >1 only changes queue management ([ADR-0004](decisions/ADR-0004-single-pi-process-session-model.md)). |
| `ARGUS_SESSION_IDLE_TTL_MS` | `1800000` (30 min) | Idle TTL for the active Pi session. Follow-up continuation is refused after expiry or after a process restart.                                                                                             |

## Storage

| Variable        | Default                   | Description                                                                                      |
| --------------- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| `ARGUS_DB_PATH` | `/var/lib/argus/argus.db` | SQLite database file. Parent directory is created if missing. `:memory:` is supported for tests. |

## REST API

| Variable          | Default                        | Description                                                                                                                                                                                                     |
| ----------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_API_HOST`  | `127.0.0.1` (image: `0.0.0.0`) | Bind interface. Inside the container the image binds `0.0.0.0` so Docker port forwarding works; host exposure stays loopback-only via the compose publish binding. For non-containerized runs keep `127.0.0.1`. |
| `ARGUS_API_PORT`  | `8090`                         | Bind port (1–65535).                                                                                                                                                                                            |
| `ARGUS_API_TOKEN` | _(unset)_                      | When set, every `/v1` endpoint except `/v1/health` requires `Authorization: Bearer <token>`. When unset, access control relies on the loopback binding.                                                         |

## Logging

| Variable               | Default   | Description                                                                                                                |
| ---------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_LOG_LEVEL`      | `info`    | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace`.                                                              |
| `ARGUS_LOG_FILE`       | _(unset)_ | Also write JSON logs to this file (e.g. `/var/lib/argus/logs/argus.log`).                                                  |
| `ARGUS_REDACT_SECRETS` | `true`    | Redact secret-like values from logs and stored execution events. Best-effort obfuscation, not a confidentiality guarantee. |

## Secrets handling

- Never commit real credentials. `.env` is gitignored; `.dockerignore` keeps
  it out of build contexts.
- In production prefer compose `environment:` from a secret manager or Docker
  secrets mounted into the container; the app reads env vars only.
- The Discord token and API token are the only secret-bearing variables.
  Discord tokens match a redaction pattern; the API token is never logged
  or echoed by the application. Redaction is best-effort (see
  docs/security.md), not a confidentiality guarantee.
