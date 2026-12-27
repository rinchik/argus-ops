# Phase 10 — Discord retirement and release

Status: **prep only**. 10.1–10.5 require the 09.5 live pilot acceptance
and explicit owner authorization; no production deletion or Discord
removal has been performed.

## Completed unattended prep (2026-12-27)

- `scripts/preflight.sh` — read-only Docker/pinned-Pi (1.10.0)/
  native-mode env checks; fails closed on a legacy Discord token.
  Verified: PASS on a synthetic env file, FAIL on the legacy `.env`.
- `scripts/backup.sh` / `scripts/restore.sh` — WAL-safe online
  SQLite snapshot, SHA-256 media manifest, config key list;
  restore verifies manifest and `PRAGMA integrity_check` before
  touching the target.
- `scripts/backup-rehearsal.sh` — disposable-container
  seed → backup → wipe → restore → assert round-trip. PASS.

## Remaining (live / owner-gated)

- 09.1–09.5: real shared profile, bidirectional continuity,
  resource/memory parity, VPN, pilot acceptance.
- 10.1: owner cutover plan, pilot DB/media backup with CLI and
  worker stopped, restore verification in an isolated instance,
  rollback rehearsal with proven artifacts.
- 10.2: Discord runtime removal (gated on 09.5 acceptance).
- 10.3–10.5: auth/deployment cleanup, rehearsal, release docs.

## Residual risks

- Host `.env` is still a legacy 1.x file with a Discord token;
  it must be replaced under 10.3, never by unattended tooling.
- File/terminal/media parity remains 09.5-scoped; core Pi tools
  work through chat.
