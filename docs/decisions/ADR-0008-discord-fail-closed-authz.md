# ADR-0008: Fail-closed Discord authorization with silent denial

- Status: accepted
- Date: 2026-12-20

## Context

The bot will run in the operator's Discord server(s). Any exposure to
unauthorized users would allow arbitrary prompt injection into an agent with
infrastructure-adjacent tooling.

## Decision

- Deny by default. A message is processed only if ALL of the following hold:
  the author is not a bot; the guild id (when present) is in
  `ARGUS_DISCORD_GUILD_IDS`; the channel id is in
  `ARGUS_DISCORD_CHANNEL_IDS`; the author id is in
  `ARGUS_DISCORD_USER_IDS`. Each dimension may be set to the explicit
  wildcard `"*"` by deliberate operator choice.
- DMs are denied (no guild id present).
- Configuration is validated eagerly: if a token is set, all three allowlists
  must be non-empty, or startup aborts. An empty allowlist can never mean
  "allow all".
- Denied messages are logged at debug level and the bot stays SILENT —
  replying would leak the bot's existence to unauthorized senders.
- The Discord connection is outbound-only (gateway WebSocket); no inbound
  ports, no webhooks.

## Consequences

- Adding a user requires an explicit config change and restart.
- Silent denial makes unauthorized probing invisible to the prober but
  visible in logs/metrics.
