# Argus Ops 2.0 implementation backlog

**Status:** implementation through synthetic native deployment is recorded. The active work is
[Phase 9 local launch](PHASE_09_TASKS.md) followed by Discord retirement. Follow [Start here](START_HERE.md).
Use the evidence already recorded for completed phases. Each task is a small verifiable slice;
run relevant checks and the full gate on the completed runtime increment. See [master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md),
[architecture/protocol](../plans/ARCHITECTURE_AND_PROTOCOL.md),
[execution contracts and gates](../plans/EXECUTION_EDGE_CASES_AND_GATES.md),
[gap review](../plans/PLAN_GAP_REVIEW_2026_12_25.md),
[shared Pi profile and handoff](../plans/SHARED_PI_PROFILE_AND_HANDOFF.md),
[security/intake](../plans/SECURITY_AND_UPSTREAM_INTAKE.md), and
[parity/validation](../plans/FEATURE_PARITY_AND_VALIDATION.md). Target file names for new modules are
intentional; inspect current code before editing. All prerequisites within each phase are sequential
unless explicitly described. A failing gate stays open. Phase 00.0 is a blocking safety prerequisite and 00.2a is the early viability gate. No implementation may depend on an unverified
upstream artifact or on real secrets in fixtures.

## Ordered task index

| Phase                         | Task cards                                   | Prerequisite                  | Progress                                                       |
| ----------------------------- | -------------------------------------------- | ----------------------------- | -------------------------------------------------------------- |
| 0 — Baseline and quarantine   | [00.0–00.6 + 00.2a](PHASE_00_TASKS.md)       | Owner requests implementation | [Phase 0 note](../progress/phases/PHASE_0_IMPLEMENTATION.md)   |
| 1 — UI foundation             | [01.1–01.5](PHASE_01_TASKS.md)               | Phase 0                       | [Phase 1 note](../progress/phases/PHASE_1_IMPLEMENTATION.md)   |
| 2 — Auth and ingress          | [02.1–02.5](PHASE_02_TASKS.md)               | Phase 1                       | [Phase 2 note](../progress/phases/PHASE_2_IMPLEMENTATION.md)   |
| 3 — Runner bridge             | [03.1–03.7 + 03.2a](PHASE_03_TASKS.md)       | Phase 2                       | [Phase 3 note](../progress/phases/PHASE_3_IMPLEMENTATION.md)   |
| 4 — Pi worker and safety      | [04.1–04.9 + 04.6a/04.8a](PHASE_04_TASKS.md) | Phase 3                       | [Phase 4 note](../progress/phases/PHASE_4_IMPLEMENTATION.md)   |
| 5 — Live chat/sessions/memory | [05.1–05.8 + 05.1a](PHASE_05_TASKS.md)       | Phase 4                       | [Phase 5 note](../progress/phases/PHASE_5_IMPLEMENTATION.md)   |
| 6 — Full UX parity            | [06.1–06.7](PHASE_06_TASKS.md)               | Phase 5                       | [Phase 6 note](../progress/phases/PHASE_6_IMPLEMENTATION.md)   |
| 7 — Argus operations          | [07.1–07.5](PHASE_07_TASKS.md)               | Phase 6                       | [Phase 7 note](../progress/phases/PHASE_7_IMPLEMENTATION.md)   |
| 8 — Qualification             | [08.1–08.6](PHASE_08_TASKS.md)               | Phase 7                       | [Phase 8 note](../progress/phases/PHASE_8_IMPLEMENTATION.md)   |
| 9 — Shared profile pilot      | [09.1a4–09.5](PHASE_09_TASKS.md)             | Approved live scope           | [Phase 9 note](../progress/phases/PHASE_9_IMPLEMENTATION.md)   |
| 10 — Release                  | [10.1–10.5](PHASE_10_TASKS.md)               | Phase 9                       | [Phase 10 note](../progress/phases/PHASE_10_IMPLEMENTATION.md) |

## Test commands

**Test shorthand (after 00.0):** `backend <file>` means `./scripts/verify.sh -- npm run test -- <file>`.
`web <file>` means `./scripts/verify.sh -- npm --prefix web run test -- <file>`.
Run relevant tests on each change and `./scripts/verify.sh` after the completed runtime work.
New test files named in cards are planned, add them in the indicated slice. Worker fixture test commands
are introduced in 03.2 and thereafter run via the newly wired verified script. Phase closure requires
all referenced F/V acceptance cases from the validation plan that are applicable to that scope.
Reference one result wherever the same case, build, fixture and environment apply. Repeat a
specialized check for a changed input, a new boundary (mock, integrated, live), a required recovery
scenario or a time-sensitive release check. Record the difference. Do not repeat the full gate
for unchanged code or for marking a card complete.
Run orchestration checks from the wrapper using Compose. Never give the test container a Docker socket.

## Phase closure checklist

- [x] Phase 0 — Baseline and quarantine. All [task cards](PHASE_00_TASKS.md) complete and evidence recorded.
- [x] Phase 1 — Independent frontend foundation. All [task cards](PHASE_01_TASKS.md) complete and evidence recorded.
- [x] Phase 2 — Private authenticated control plane. All [task cards](PHASE_02_TASKS.md) complete and evidence recorded.
- [x] Phase 3 — Containerized Pi worker and typed bridge. All [task cards](PHASE_03_TASKS.md) complete and evidence recorded.
- [x] Phase 4 — Containerized Pi execution and safety gates. All [task cards](PHASE_04_TASKS.md) complete; remaining live launch checks are in Phase 9.
- [x] Phase 5 — Live sessions, chat, resources and memory. All [task cards](PHASE_05_TASKS.md) complete and evidence recorded.
- [x] Phase 6 — Complete Pi Web parity. All [task cards](PHASE_06_TASKS.md) complete and evidence recorded.
- [x] Phase 7 — Durable Argus history and operational features. All [task cards](PHASE_07_TASKS.md) complete and evidence recorded.
- [x] Phase 8 — Security and resilience qualification. All [task cards](PHASE_08_TASKS.md) complete and evidence recorded (synthetic qualification complete; local launch follows Phase 9).
- [ ] Phase 9 — Working local shared-profile application. Remaining [task cards](PHASE_09_TASKS.md).
- [ ] Phase 10 — Discord retirement and release. All [task cards](PHASE_10_TASKS.md) complete and evidence recorded.

## Final acceptance

- Every phase note lists actual tested commands and result, implemented files, commit(s), deviations,
  active risk and handoff. Every task is done or deliberately superseded by an equivalent tested card.
- The owner can open the local app, log in, use existing native Pi skills/extensions/memory/sessions in both directions with the existing CLI,
  select their local model, execute supported container diagnostics and interact with approved maintenance
  workflows from the browser. Applicable app acceptance cases pass; owner-managed remote network
  checks do not gate local use. Genuine technical
  limitations must be resolved or explicitly accepted without misrepresenting full parity.
- No unreviewed upstream code or dependency in release; no public ingress, external inference or
  Discord runtime; real profile remains authoritative and shared through scoped worker mounts; protected except normal Pi writes and
  explicit owner-approved changes. Confirm legacy/new stats, audit, recovery, source/license notices,
  auth, and runtime/dependency checks. Full verification passes and local commits are clean.
