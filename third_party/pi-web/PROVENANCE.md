# Provenance — adopted Pi Web files

Upstream: `https://github.com/agegr/pi-web`, tag **v0.9.3**,
commit **`0876cf4eecdc345da3a58f4418d5af96e45b33e7`**
(2026-09-23). License: MIT (see `LICENSE`, `NOTICE`). Intake
policy: [ADR-0027](../../docs/decisions/ADR-0027-donor-pi-web-intake-and-port-policy.md).
Review evidence: `application_roadmap/2026/12/02-argus_ops_2_0/progress/artifacts/phase-0/`
(`UPSTREAM_CANDIDATE.md`, `UPSTREAM_REVIEW_MATRIX.md`,
`DEPENDENCY_REVIEW.md`). Reviewed by: Muse Glimmer 1.5
30B NVFP4 via Pi (00.4–00.5).

## Adopted files (approved; import in the phase that needs them)

| Upstream path       | Blob hash                                | Content SHA-256                                                  | Planned Argus target        | Status                     |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------- | --------------------------- | -------------------------- |
| `lib/ansi.ts`       | 1a074d88dfd9c2b089d61fa42bcb19adffcba621 | 5e31b7051b71ce946009877960a3c4866848d069e434ecaeb5b0735f4c69433c | `web/src/lib/ansi.ts`       | Approved, not yet imported |
| `lib/file-paths.ts` | dfa77e7b6fda515538376cbc94b9befc5bf9d0e3 | d25e553db9db6b2b15b7888ec96544c71fb21fbfc57ae4e1435260d67b11f720 | `web/src/lib/file-paths.ts` | Approved, not yet imported |

Both files are dependency-free pure helpers. Offline execution
evidence: `lib/ansi.test.mjs` 3/3 passing in a `--network none`
container (00.5). If an upstream update changes either file's
SHA-256, re-review is required before import.

## Not adopted

Everything else in the v0.9.3 tree is excluded or
`review required` per the review matrix. In particular: no
upstream `app/api/**` route, `bin/**` installer/launcher,
`node-pty` terminal, `npx` helper, auth/model-config/skill or
plugin install code, self-update, or `dangerouslySetInnerHTML`
component is included. The upstream `package-lock.json` and
dependency graph are not adopted.

## Adoption log

- 01.1 (2026-12-25): no upstream UI files adopted. Only types and
  mock ports were added (`web/src/api/native-types.ts`,
  `web/src/features/chat/`, `web/src/features/workspace/`). The
  two approved helpers above remain unimported until a phase
  needs them.

## Phase 1 port (tasks 01.1-01.5)

Phase 1 adopted **no upstream files**. All new frontend code is
Argus-authored against the 01.1 typed ports:

- `web/src/api/native-types.ts`, `web/src/api/client.ts`
  (`NativeClient` contract only)
- `web/src/features/chat/*` (ports, Composer, MessageList, MockChat)
- `web/src/features/workspace/*` (WorkspacePort, Sidebar)
- `web/src/features/resources/*` (ResourceBrowser, SettingsPanel,
  extension-config validation)

Presentational layout concepts (session sidebar, panel toggles,
composer shape) follow the reviewed matrix categories only.
No upstream `/api/*`, `lib/terminal-manager.ts`, `lib/npx.ts`,
auth/model-config/skill/plugin install, self-update, or
`dangerouslySetInnerHTML` components were copied. No new runtime
or dev dependencies were added in Phase 1 (`package.json` and
`web/package.json` unchanged since 301c4f8).
