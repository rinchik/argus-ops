# ADR-0018: Record every channel interaction with attribution

- Status: **accepted** (2026-12-21; implemented: migration v2,
  adapter choke-point recording, dashboard attribution)
- Related plan: `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md` (Phases 1–2)

## Context

Control commands (`!status`, `!help`, `!abort`) are handled directly by
`DiscordAdapter` and never persisted; only task submissions and their
results reach the `messages` table. The `messages` schema has no sender,
direction, kind, or external message id, so the dashboard cannot show
_who sent what and when_ — an operator-visible gap reported on
2026-12-21 (`!status` answered correctly in Discord, invisible in the
dashboard).

## Decision

Persist **every** authorised inbound message and **every** outbound
reply (including control-command replies) as `messages` rows, attributed
with sender id/display name, channel-native message id
(`external_message_id`; a Discord snowflake today, a web client id
later), sender-side timestamp (`sent_at`, distinct from persisted
`created_at`), direction, and kind
(`task`/`command`/`ack`/`result`/`error`/`progress`; `denied` and
`system` reserved). Command-only interactions use `task_id = NULL`.
Task-bound inputs are recorded once by `TaskManager` against the
created task (sender fields passed through `SubmitInput`); command-only
inbound rows and all outbound replies are recorded by the adapter at
its single `sendTo` choke point. Denied messages stay silent and
unrecorded (plan D2 default (a)); a redacted audit row (D2=b) remains
a future, explicit decision.

## Consequences

- Migration v2 (nullable additive columns only, backfilled from `role`);
  FTS5 indexing is unchanged — control-command text (inbound and
  outbound) remains searchable, `kind`/`direction` filters are available
  on `GET /v1/conversations/:id/messages` for noise control instead.
  Migration v2 also reserves the `message_attachments` metadata table
  for Phase 10 media.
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
