# Phase 0 · Baseline and quarantine

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_00_TASKS.md) · [Progress index](README.md)

**Status:** in progress. Card 00.0 done; next card 00.1.

## Current checkpoint

00.0 isolation is complete and the full gate passes through
`./scripts/verify.sh`. Next single action: 00.1 — record the current
baseline (git hash, component/route/schema/test inventory, synthetic
browser evidence) without runtime or secret changes.

- Prerequisite for 00.1: none beyond 00.0 (met).
- First card remaining: 00.1.
- Validation: `./scripts/verify.sh` passes (see 00.0 record below).
- Deviations or blockers: none. Production `compose.yaml` still loads
  the real `.env` by design; only test/dev were isolated.

## Task completion records

### Task: 00.0 — Isolate test/dev inputs before running any tests

State: done

Files changed:

- `compose.yaml` (production only), `compose.test.yaml`,
  `docker/test.env`, `docker/test-workspace/README.md`
- `scripts/verify.sh`, `scripts/dev.sh`, `scripts/lib-stage.sh`,
  `scripts/check-isolation.sh`
- `test/verify-isolation.test.ts`, `.dockerignore`, `.gitignore`
- `AGENTS.md`, `README.md`, `docs/deployment.md`,
  `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: test/dev no longer inject the real `.env` or mount the host
workspace. The wrapper stages tracked plus intended untracked source
outside the repo, rejects `.env`/database/key/symlink paths, scrubs
inherited `ARGUS_*`/`COMPOSE_*` variables, asserts the rendered Compose
config (staging bind, synthetic env, no socket/production volumes/
`0.0.0.0`), and runs the in-container isolation check before the
requested command with project `argus-ops-test` and `--no-deps`.
Production renders unchanged (`argus` only, real `.env`).

Tests: `./scripts/verify.sh -- npm run test -- test/verify-isolation.test.ts`
— isolation check passed, 6/6. Full `./scripts/verify.sh` — exit 0:
format:check, lint, typecheck, backend 213 passed / 6 skipped, build,
web 20 passed. Static `docker compose config` renders verified for
test, dev, and production profiles.

Security: no real `.env`, host workspace, profile, Docker socket, or
production volume reaches test/dev; synthetic fake-only env; integration
tests disabled (`ARGUS_INTEGRATION_TESTS=0`). No secrets staged,
printed, or committed. Two staging bugs found and fixed during the
gate (rejected `docker/test.env` allowlist; `set -e` exit on the final
pre-flight grep), plus one Prettier fix — each in its own commit.

Deviation / remaining risk: none. Clean release deployment proof
remains in 08.6; real-profile work starts only at phase 9.

Commit: c9d79ac (Compose isolation), 7791975 (wrappers + fixture),
1040625 (Prettier fix); docs/phase-note commit follows in this chunk.

Next: 00.1 — record current baseline with synthetic fixtures only.
