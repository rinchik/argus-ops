# Configuration reference

The loader (`src/config/index.ts`) validates the remaining variables
eagerly at startup with a zod schema and **fails closed**: any invalid or
incomplete value aborts the process with a message listing every
offending field. There is no degraded mode. See
[ADR-0013](decisions/ADR-0013-eager-fail-closed-config.md) and
[ADR-0017](decisions/ADR-0017-config-simplification.md).

Argus Ops is a strictly single-machine deployment (one Mac mini, Ollama
on the host, dashboard/API on one configured host interface — loopback
by default), so the surface is deliberately
small. Only operator-specific values are variables, supplied via the
optional `.env` file next to `compose.yaml` (see `.env.example`); the
`ARGUS_PI_PROVIDER`/`ARGUS_PI_MODEL` defaults are also baked into the
image. Everything else is a constant or derived at runtime — listed in
[Fixed values](#fixed-values--not-variables) below — and setting a
removed variable has no effect. Copy `.env.example` to `.env` and
adjust. Never commit `.env`.

## Discord

| Variable                       | Default   | Description                                                                                                                                                |
| ------------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_DISCORD_TOKEN`          | _(unset)_ | Bot token. **Enables** the Discord adapter; without it the adapter stays disabled (warning logged) and the rest of the app still runs. Treat as a secret.  |
| `ARGUS_DISCORD_GUILD_IDS`      | _(empty)_ | Comma-separated guild ids. Required non-empty when a token is set. `*` allows all guilds.                                                                  |
| `ARGUS_DISCORD_CHANNEL_IDS`    | _(empty)_ | Comma-separated channel ids. Required non-empty when a token is set. `*` allows all channels (not recommended).                                            |
| `ARGUS_DISCORD_USER_IDS`       | _(empty)_ | Comma-separated user ids. Required non-empty when a token is set. `*` allows all users (not recommended).                                                  |
| `ARGUS_DISCORD_COMMAND_PREFIX` | `!`       | Prefix for control commands (1–4 chars).                                                                                                                   |
| `ARGUS_PROGRESS`               | `false`   | `true` sends per-tool progress lines (tool name only, never arguments/results). Channel-neutral (Phase 6); `ARGUS_DISCORD_PROGRESS` is a deprecated alias. |

**Authorization is deny-by-default**: a message is processed only when the
author is not a bot, and guild, channel, and user all pass their allowlists.
DMs are denied. Denied messages are logged at debug level and the bot stays
silent ([ADR-0008](decisions/ADR-0008-discord-fail-closed-authz.md)).

Validation rule: if `ARGUS_DISCORD_TOKEN` is set, all three allowlists must
contain at least one entry or startup aborts.

## Pi agent engine

| Variable            | Default                                  | Description                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_PI_PROVIDER` | `ollama` (prefilled)                     | Provider passed to `pi --provider`.                                                                                                                                                                                                                                                                                                                                                                   |
| `ARGUS_PI_MODEL`    | `muse-glimmer-1.5:30b-nvfp4` (prefilled) | Model pattern (`provider/id[:thinking]`). Change here for a different local model; not a hardcoded dependency.                                                                                                                                                                                                                                                                                        |
| `ARGUS_PI_THINKING` | _(unset)_                                | `off` \| `minimal` \| `low` \| `medium` \| `high` \| `xhigh` \| `max`.                                                                                                                                                                                                                                                                                                                                |
| `ARGUS_PI_TOOLS`    | `read,grep,find,ls,bash`                 | Comma-separated tool allowlist passed to `pi --tools`. Must contain at least one entry; names are validated as single tokens and de-duplicated. `bash` enables command execution **inside the container only**; `edit`/`write` are excluded by default. Remove `bash` for read-only inspection ([docs/security.md](security.md), [ADR-0021](decisions/ADR-0021-bash-and-readonly-host-workspace.md)). |
| `HOST_WORKSPACE`    | `/Volumes/Projects/workspace`            | Host directory bind-mounted **read-only** at `/host-workspace` in the container for agent documentation lookup. Compose-level variable (read from `.env`); set it on non-macOS hosts.                                                                                                                                                                                                                 |

## Pi resources

| Variable                       | Default   | Description                                                                         |
| ------------------------------ | --------- | ----------------------------------------------------------------------------------- |
| `ARGUS_PI_SKILL_DIRS`          | _(empty)_ | Comma-separated extra skill directories passed as `--skill` at spawn.               |
| `ARGUS_PI_EXTENSION_DIRS`      | _(empty)_ | Comma-separated extra extension directories passed as `--extension`.                |
| `ARGUS_PI_PROMPT_DIRS`         | _(empty)_ | Comma-separated extra prompt-template directories passed as `--prompt-template`.    |
| `ARGUS_PI_PACKAGE_DIRS`        | _(empty)_ | Comma-separated Pi package directories passed as `--extension` (package discovery). |
| `ARGUS_PI_EXTENSIONS`          | _(empty)_ | Comma-separated explicit extension files.                                           |
| `ARGUS_PI_SKILLS`              | _(empty)_ | Comma-separated explicit skill files/directories.                                   |
| `ARGUS_PI_PROMPT_TEMPLATES`    | _(empty)_ | Comma-separated explicit prompt-template files.                                     |
| `ARGUS_PI_NO_EXTENSIONS`       | `false`   | Disable extension discovery (`--no-extensions`).                                    |
| `ARGUS_PI_NO_SKILLS`           | `false`   | Disable skill discovery (`--no-skills`).                                            |
| `ARGUS_PI_NO_PROMPT_TEMPLATES` | `false`   | Disable prompt-template discovery.                                                  |

These default to empty/disabled and are only needed when mounting host
resources read-only (see [pi-resources.md](pi-resources.md) for mounting
and package installation). The Ollama base URL is not a variable: it is
derived from the `ollama` provider's `baseUrl` in the agent dir's
`models.json`.

## API

| Variable                   | Default                                          | Description                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARGUS_API_BIND`           | `127.0.0.1`                                      | **Compose-level.** Host interface the API is published on (`${ARGUS_API_BIND:-127.0.0.1}:${ARGUS_API_HOST_PORT:-8090}:8090`). Set to the LAN/VPN interface IP for remote access. **Never `0.0.0.0`** ([ADR-0023](decisions/ADR-0023-lan-single-interface-publish.md)). |
| `ARGUS_API_HOST_PORT`      | `8090` (compose) / `18090` (`docker/native.env`) | **Compose-level.** Non-standard host port for this machine to avoid conflicts with other local services; 8091 is reserved for isolated `scripts/native-smoke.sh` runs. In-container bind stays `8090`.                                                                 |
| `ARGUS_API_ALLOWED_HOSTS`  | _(empty)_                                        | Comma-separated extra `Host`-header values accepted by the DNS-rebinding guard (loopback names are always allowed). Must include the `ARGUS_API_BIND` address when publishing off-loopback, or every request gets `421`.                                               |
| `ARGUS_API_TOKEN`          | _(unset)_                                        | Bearer token. When set, every `/v1/*` except `/v1/health` requires `Authorization: Bearer <token>`. **Required** whenever `ARGUS_API_BIND` is non-loopback: non-loopback requests without a configured token are `401` (fail closed).                                  |
| `ARGUS_AUTH_MODE`          | `legacy`                                         | `legacy` (1.x) or `v2` (browser login, ADR-0028). `v2` fails startup without a session secret and an owner credential.                                                                                                                                                 |
| `ARGUS_WEB_SESSION_SECRET` | _(unset)_                                        | Dedicated v2 session secret, at least 32 characters and distinct from `ARGUS_API_TOKEN`. Required in `v2` mode.                                                                                                                                                        |

LAN publishing is the three variables together; the server still binds
`0.0.0.0:8090` inside the container (Docker forwarding needs it) — host
exposure is decided only by the Compose publish. Binding a specific IP
replaces loopback access; use the LAN IP locally too.

## Fixed values — not variables

These were once environment variables; for a single-machine container
deployment they have no sensible variation, so they are constants in
`src/config/index.ts` (or derived at runtime). Do not set them in `.env`.

| Value                            | Fixed value                                                            | Why                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Data root / DB path              | `/var/lib/argus`, DB at `/var/lib/argus/argus.db`                      | One named volume holds all persistent state; dev/test use separate volumes, not different paths.                                 |
| Pi workdir                       | `/var/lib/argus/workspace`                                             | Seeded from the image; the Pi child spawns with this cwd.                                                                        |
| Pi agent dir                     | `/var/lib/argus/pi-config`                                             | Isolated from any host Pi config; seeded from the image.                                                                         |
| Appended instructions            | `<agentDir>/agent-instructions.md`, only if present                    | Derived from the agent dir.                                                                                                      |
| Pi executable                    | `pi` (global install in the image)                                     | There is exactly one pinned Pi (1.12.0).                                                                                         |
| API bind                         | `0.0.0.0:8090` in-container                                            | Docker port forwarding needs it; host exposure is one interface IP via `ARGUS_API_BIND` (loopback by default).                   |
| Host allowlist                   | loopback (`localhost`, `127.0.0.1`, `::1`) + `ARGUS_API_ALLOWED_HOSTS` | DNS-rebinding guard rejects other `Host` headers with `421`. See [ADR-0023](decisions/ADR-0023-lan-single-interface-publish.md). |
| Task concurrency                 | `1`                                                                    | One long-lived Pi process serializes executions anyway (ADR-0004).                                                               |
| Session idle TTL                 | 30 minutes                                                             | Session/context policy (ADR-0004/ADR-0014).                                                                                      |
| Pi execution / shutdown timeouts | 15 min / 10 s                                                          | Shutdown budget is coordinated with `stop_grace_period`.                                                                         |
| Logging                          | stdout only, redaction always on                                       | `docker compose logs` is the log surface; disabling redaction would be a security regression.                                    |

## Secrets handling

- Never commit real credentials. `.env` is gitignored; `.dockerignore` keeps
  it out of build contexts.
- The app reads env vars only (the optional `.env` file); there is no
  secret-manager integration on this single-machine deployment.
- The Discord token and API token are the only secret-bearing variables.
  Discord tokens match a redaction pattern; the API token is never logged
  or echoed by the application. Redaction is best-effort (see
  docs/security.md), not a confidentiality guarantee.

## Owner credential bootstrap (2.0 v2 auth)

With `ARGUS_AUTH_MODE=v2` and `ARGUS_WEB_SESSION_SECRET` set, create
or rotate the owner credential inside the running container. The
password is read from stdin — never pass it on the command line:

```sh
printf '%s' "$OWNER_PASSWORD" | docker compose exec -T argus npm run auth:bootstrap
```

The command stores only a scrypt hash in `owner_credentials`
(migration v3) and records a safe `auth_audit` event. It refuses to
run in `legacy` mode or for passwords shorter than 8 characters.
