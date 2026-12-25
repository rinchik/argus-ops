# ADR-0020: Web chat over VPN as primary interface; Discord optional, then removed

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: **accepted in part** (2026-12-21): Phase 6 ingest core and
  Phase 7 web chat implemented (write API through ingest, `Chat` page,
  non-loopback token enforcement). Phase 8 (Discord deprecation/
  removal) remains proposed, gated on a soak period (D9).
- Related plan: `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md` (Phases 6–8)

## Context

Discord is currently the only input channel: the API is read-only
(ADR-0012), the dashboard cannot submit tasks, and `src/app.ts` wires a
single Discord adapter/notifier. A bot token grants gateway access to
all invited guilds, the Message Content intent relays every prompt and
result through a third-party service, and allowlists are hand-maintained
ID lists. The operator wants a locally deployable chat interface,
reached over VPN, with Discord no longer treated as the primary (or
only) source.

The engine already has the right seams — `InboundMessage`,
`ChannelAdapter`, `Notifier`, `ConversationKey` in `src/core/types.ts`
— but the Discord adapter bypasses them (direct discord.js handling,
single `notifierRef`, Discord-sourced `progressEnabled`).

## Decision (proposed)

1. **Channel-agnostic core first** (Phase 6): a shared ingest pipeline
   (authz → conversation → commands → task ops → persistence →
   notifier), a generic task-operations interface, and a multi-adapter
   notifier registry. Adapters own only transport, authorization, and
   outbound rendering.
2. **Web chat as primary** (Phase 7): three write endpoints
   (`POST /v1/tasks`, `…/:id/continue`, `…/:id/cancel`) through the
   same ingest pipeline with `source='web'`, a chat UI in the existing
   `web/` SPA served same-origin, and VPN-only publishing (VPN
   interface IP or loopback + tunnel; never `0.0.0.0`). Non-loopback
   access requires `ARGUS_API_TOKEN` — fail closed when unset.
3. **Discord deprecated, then removed** (Phase 8): token-gated and
   functional during a soak period, then deleted with its dependency
   and config. Existing `source='discord'` history is retained
   read-only (ADR-0014); removal is a single reversible release
   (previous image + token restores it).

## Consequences

- ADR-0012's read-only API is superseded for the three chat endpoints
  only; the dashboard stays read-only except through the chat.
- One more migration concern: conversation identity becomes
  channel-generic (`external_id`); existing Discord columns/rows are
  preserved, not migrated destructively.
- VPN binding becomes an operator decision (D8) and the first
  non-loopback exposure of the API — authentication must land with it,
  not after.
- Until Phase 7 ships, Discord remains the only way to submit work;
  removal must never precede a working web chat.

## Alternatives considered

- **Keep Discord, add web chat as a second equal channel**: doubles the
  surface to secure forever; rejected — the operator's concern is the
  Discord dependency itself.
- **Separate desktop client first**: heavier deployment story for a
  single operator; the same-origin SPA (D7=a) is deployable with the
  existing image, and a shell can be added later against the same API.
- **Public web chat with login**: explicitly out of scope; VPN + token
  is the intended trust model for a single-user tool.
