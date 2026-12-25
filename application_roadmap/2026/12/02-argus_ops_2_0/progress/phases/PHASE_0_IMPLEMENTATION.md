# Phase 0 · Baseline and quarantine

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_00_TASKS.md) · [Progress index](README.md)

**Status:** complete. All cards 00.0–00.6 done; next card 01.1.

## Current checkpoint

00.0–00.3 are complete. Next single action: 00.4 — review
candidate file batches (manifest, package/build, privileged
endpoints first); classify every proposed file, no imports yet.

- Prerequisite for 00.4: none beyond 00.3 (met).
- First card remaining: 00.4.
- Validation: full gate passes (see 00.1 record).
- Deviations or blockers: host Pi 1.11.0 vs container pin 1.10.0;
  memory store engine unverified; browser screenshots blocked by
  host Firefox sandbox.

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

### Task: 00.1 — Record current baseline

State: done

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/BASELINE_INVENTORY.md`
- `compose.test.yaml` (isolated-dev Discord fix, commit 397b777)
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: baseline hash `ad6244a3f9e501b84d587c0c7be56b965a27c354`
recorded with 00.0 isolation evidence; components, 20 API routes,
schema v1–v2, 11 web routes, and test coverage inventoried from
source; synthetic isolated-dev API evidence captured (all probed
endpoints 200, empty DB, metrics counts recorded); old `.env` /
host-workspace inheritance documented. No runtime code or secrets
changed.

Tests: full `./scripts/verify.sh` — exit 0 (backend 213 passed /
6 skipped, web 20 passed). Baseline counts match the 00.0 gate.

Security: evidence used only the synthetic `docker/test.env` and an
isolated dev volume; host Ollama model names withheld (count only);
no profile, session, or credential data recorded.

Deviation / remaining risk: Firefox headless cannot launch in this
sandbox (`xattr: Operation not permitted`), so desktop/mobile
screenshots were not captured — HTTP 200 + jsdom tests only. The
fake Discord token made isolated dev abort before `api.listen`;
dev is now API-only (397b777). Live Pi/Ollama integration tests not
run in the baseline gate.

Commit: 397b777 (dev Discord fix); baseline inventory + phase-note
commit follows in this chunk.

Next: 00.2 — native Pi metadata inventory, read-only.

### Task: 00.2 — Inventory native Pi metadata, read-only

State: done

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/NATIVE_CAPABILITY_INVENTORY.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: host Pi 1.11.0 at `/opt/homebrew/bin/pi` vs container
pin 1.10.0 recorded; `--agent-dir`/`--session-dir` overrides
confirmed; default profile layout inventoried by category/count
only (154 JSONL sessions in 18 cwd groups, skills/extensions
counts, 3 memory-named entries); `models.json` lists only `ollama`
(key names only — no values); Darwin-only, package auto-install,
memory-engine, and cwd-mapping gaps recorded. No Pi process,
extension, or profile content was started or read.

Tests: no code changed; the 00.1 full gate remains the last
full-gate run (unchanged code since).

Security: only metadata/counts/key names committed; auth, settings
values, session and memory contents excluded by construction.

Deviation / remaining risk: version drift (1.11.0 vs 1.10.0) and
unverified memory store are blockers for shared-profile claims,
carried to 00.2a/phase 4.

Commit: 00.2 inventory commit (this chunk).

Next: 00.2a — early shared-profile feasibility spike.

### Task: 00.2a — Early shared-profile feasibility spike

State: done (session continuity proven with conditions; memory and
extension parity explicitly not proven — see record)

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/PI_COMPATIBILITY_SPIKE.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: host Pi 1.11.0 created synthetic session `spike-x`;
container Pi 1.10.0 reopened the same ID/file by path
(messageCount 2 → 4, host-visible append). Container-native
create/reopen also proven. Concrete gaps recorded: identical
absolute paths required (cwd-mismatch prompt, no override),
`--approve` trust required, writable agent root required
(trust.json.lock EROFS), reopen by path not `--session-id`,
lazy session-file creation, `--offline` required. Fake provider
only; no real profile/session/memory touched.

Tests: RPC harness runs recorded in PI_COMPATIBILITY_SPIKE.md
(host create, host reopen, container create, container reopen,
identical-path cross-boundary reopen). No code changed; synthetic
fixture directories removed after the spike.

Security: synthetic agent/session/work dirs only, fake unreachable
provider, no inference. Memory/extension parity not claimed.

Deviation / remaining risk: memory store engine unproven and no
extension fixture loaded — phase 4/5 blockers for parity claims.

Commit: 00.2a spike commit (this chunk).

Next: 00.3 — acquire exact Pi Web source in quarantine.

### Task: 00.3 — Acquire exact Pi Web source in quarantine

State: done

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/UPSTREAM_CANDIDATE.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: pinned v0.9.3 commit 0876cf4e acquired in a disposable
non-root quarantine container (hooks disabled, no submodules,
--no-checkout); 570 blobs, no symlinks/submodules, single
executable bin/pi-web.js; MIT license verified; unsigned tag
recorded with compensating review. No upstream code executed or
imported. Three advisories recorded, two high (skills-install RCE).

Tests: git ls-remote / ls-tree / cat-file metadata only; GitHub
API release and advisory lookups.

Security: quarantine had no profile, .env, SSH, Docker socket, or
Argus volumes; upstream AGENTS.md not followed.

Deviation / remaining risk: unsigned tag; advisory fixes in
v0.9.3 unverified until 00.4 traces the affected routes.

Commit: 00.3 candidate commit (this chunk).

Next: 00.4 — review candidate file batches.

### Task: 00.4 — Review candidate file batches

State: done (classification pass; imports still blocked by 00.5/00.6)

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/UPSTREAM_REVIEW_MATRIX.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: all top-level areas and all 68 API route files
classified by batch (A manifest/build, B privileged endpoints,
C security-sensitive lib, D pure helpers, E components/hooks,
F non-runtime) with blob hashes, risk, decision, and Argus
target. Privileged handlers default to exclude/rewrite; the
two high GHSA skills-install routes are excluded outright.

Tests: read-only git show/git grep tracing in quarantine;
no code executed, no imports.

Security: child_process/node-pty/eval/dangerouslySetInnerHTML
surfaces located and excluded or marked rewrite; untraced
files stay review required.

Deviation / remaining risk: ~120 lib/component files not yet
individually traced - they remain blocked from import.

Commit: 00.4 matrix commit (this chunk).

Next: 00.5 — lock and dependency qualification.

### Task: 00.5 — Lock and dependency qualification

State: done (adopted subset only)

Files changed:

- `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/DEPENDENCY_REVIEW.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  this note

Acceptance: adopted subset (lib/ansi.ts, lib/file-paths.ts)
qualified with zero dependencies, content SHAs, and MIT
license; full upstream lockfile (1010 packages, 9 install
scripts, 11 missing-integrity packages) documented and
excluded; allowed-script rationale (none for the subset) and
update procedure recorded. V07 adversarial intake and V08
offline execution evidenced.

Tests: offline (--network none) container run: ansi tests
3/3 pass; file-paths synthetic-input checks pass.

Security: no upstream install/postinstall script ever ran;
quarantine fetch was --no-checkout.

Deviation / remaining risk: all other upstream dependencies
remain unqualified and excluded.

Commit: 00.5 dependency review commit (this chunk).

Next: 00.6 — finalize intake ADR and implementation handoff.

### Task: 00.6 — Finalize intake ADR and implementation handoff

State: done

Files changed:

- `docs/decisions/ADR-0027-donor-pi-web-intake-and-port-policy.md`
- `third_party/pi-web/LICENSE`, `third_party/pi-web/NOTICE`,
  `third_party/pi-web/PROVENANCE.md`
- `application_roadmap/2026/12/02-argus_ops_2_0/backlog/PHASE_00_TASKS.md`,
  `application_roadmap/2026/12/02-argus_ops_2_0/backlog/ARGUS_OPS_2_0_BACKLOG.md`,
  progress index, this note

Acceptance: ADR-0027 accepted (pin/quarantine/classify, two
dependency-free adopted helpers with planned targets, privileged
code rewritten or excluded, provenance mandatory, manual
re-review on update). third_party/pi-web holds MIT LICENSE,
NOTICE, and PROVENANCE with blob hashes + content SHAs. No
upstream server or installer deployed; no upstream code
imported yet. Phase 0 exit criteria met: synthetic isolation
and full gate, baseline + inventories, compatibility spike
(session continuity proven with conditions), verified intake
record, S2 + V07–V08 evidence. Next card: 01.1.

Tests: full ./scripts/verify.sh run at phase close (see
commit message); no code changed in this card.

Security: provenance-only third_party addition; LICENSE is
the upstream MIT text; no upstream code executed.

Deviation / remaining risk: memory and extension parity
unproven (phase 4/5 blockers); browser screenshots blocked
by host Firefox sandbox (retake in phase 1/6).

Commit: 00.6 intake commit (this chunk).

Next: 01.1 — Typed frontend port scaffold.
