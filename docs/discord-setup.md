> **RETIRED (Phase 10):** Discord support was removed after the local
> web console passed acceptance. This document is historical only;
> do not configure `ARGUS_DISCORD_*` (the variables are ignored).

# Discord setup

> **Legacy 1.x:** Discord is scheduled for full retirement in 2.0, under
> [ADR-0025](decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md). These instructions
> apply only while operating the existing 1.x release.

Argus Ops connects to Discord as an official **bot** account over an
outbound-only gateway WebSocket. No inbound ports, no webhooks, no OAuth.

## 1. Create the bot application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications)
   and create an application (e.g. `argus-ops`).
2. **Bot** page → reset/generate the token. This is `ARGUS_DISCORD_TOKEN`;
   treat it as a secret (it is gitignored and redacted if it leaks into logs).
3. **Bot** page → under _Privileged Gateway Intents_, enable
   **Message Content Intent**. The adapter requests exactly three intents:
   `Guilds`, `GuildMessages`, `MessageContent`.
4. (Optional) _Installation_ / OAuth2 URL generator: scope `bot`, permissions
   `View Channels`, `Send Messages`, `Read Message History`. Invite the bot to
   your server with those permissions only — the bot never needs
   administrator rights.

## 2. Collect the allowlist ids

Authorization is **deny by default**
([ADR-0008](decisions/ADR-0008-discord-fail-closed-authz.md)): a message is
processed only when guild, channel, and user all pass their allowlists.

With Discord **Developer Mode** on (User Settings → Advanced), right-click
and _Copy ID_:

- **Server ID** → `ARGUS_DISCORD_GUILD_IDS` (comma-separated)
- **Channel ID** of the ops channel(s) → `ARGUS_DISCORD_CHANNEL_IDS`
- **Your user ID** (and any other allowed operators) →
  `ARGUS_DISCORD_USER_IDS`

Each list may contain `*` to allow that dimension entirely; this is not
recommended for channels or users. DMs are always denied. If a token is set
but any list is empty, startup aborts (fail-closed config).

Denied messages are logged at debug level and the bot stays **silent** — it
never reveals its existence to unauthorized senders.

## 3. Configure and start

```ini
# .env
ARGUS_DISCORD_TOKEN=***
ARGUS_DISCORD_GUILD_IDS=123456789012345678
ARGUS_DISCORD_CHANNEL_IDS=234567890123456789
ARGUS_DISCORD_USER_IDS=345678901234567890
ARGUS_DISCORD_COMMAND_PREFIX=!
ARGUS_DISCORD_PROGRESS=false
```

```sh
docker compose up -d --build
docker compose logs argus | grep discord   # expect "discord connected"
```

## 4. Commands

| Command                        | Effect                                          |
| ------------------------------ | ----------------------------------------------- |
| `!status`                      | list recent tasks for this conversation         |
| `!abort <taskId>`              | cancel a queued or running task                 |
| `!continue <taskId> <message>` | follow up on a task while its session is active |
| `!help`                        | usage overview                                  |

Any other message is accepted as a **new task** (independent request, fresh
agent session). Unknown `!<word>` commands are treated as plain messages so
nothing is silently lost.

## 5. What the bot sends back

- task acceptance lines (`Task <id> accepted and queued.`)
- the agent's **final text** for completed tasks (chunked to Discord's 2000
  character limit with `(n/m)` markers)
- sanitized error lines for failures/cancellations
- optional progress lines with the tool **name only** when
  `ARGUS_DISCORD_PROGRESS=true`

Raw reasoning, tool arguments/results, and logs are **never** sent to
Discord ([ADR-0009](decisions/ADR-0009-no-raw-output-to-channels.md));
inspect them via the REST API instead.

## Troubleshooting

| Symptom                                     | Likely cause                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `discord login failed` in logs              | invalid/revoked token                                                                                                                  |
| bot never replies                           | sender not in all three allowlists (check Developer Mode ids); check debug logs (`ARGUS_LOG_LEVEL=debug`) for `discord message denied` |
| replies with "Continuation ... unavailable" | the task's session expired (idle TTL) or the agent process restarted since — by design, see ADR-0014                                   |
| no Message Content                          | enable the privileged intent in the Developer Portal and restart the bot                                                               |
