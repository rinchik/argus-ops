# ADR-0018: Record every channel interaction with attribution

- Status: **proposed** (2026-12-21; implementation not started)
- Related plan: `docs/plans/2026-12-21-interaction-visibility-and-capability-parity.md` (Phases 1–2)

## Context

Control commands (`!status`, `!help`, `!abort`) are handled directly by
`DiscordAdapter` and never persisted; only task submissions and their
results reach the `messages` table. The `messages` schema has no sender,
direction, kind, or external message id, so the dashboard cannot show
_who sent what and when_ — an operator-visible gap reported on
2026-12-21 (`!status` answered correctly in Discord, invisible in the
dashboard).

## Decision (proposed)

Persist **every** authorised inbound message and **every** outbound
reply (including control-command replies) as `messages` rows, attributed
with sender id/display name, Discord message id, sender-side timestamp
(`sent_at`, distinct from persisted `created_at`), direction, and kind
(`task`/`command`/`ack`/`result`/`error`/`progress`). Command-only
interactions use `task_id = NULL`. Denied messages stay silent and
unrecorded as messages; whether they get a redacted audit row is
decision D2 in the plan, not assumed here.

## Consequences

- Migration v2 (nullable additive columns only); FTS5 behaviour for
  control-command text must be decided explicitly in the implementing
  change.
- The dashboard Conversation/Overview views gain attribution; no new
  write paths and no API authentication changes.
- Denials remain fail-closed and silent (ADR-0008 untouched).
- Storage grows with command traffic; retention is still out of scope
  (baseline never deletes history automatically).

## Alternatives considered

- **Log-only**: keeps the gap; the operator would still need container
  logs to reconstruct who said what.
- **Separate `channel_events` table**: cleaner separation, but duplicates
  conversation threading, search, and dashboard code for a second feed.
  Rejected unless Phase 1 reveals the `messages` role enum cannot carry
  the needed kinds without confusion.
