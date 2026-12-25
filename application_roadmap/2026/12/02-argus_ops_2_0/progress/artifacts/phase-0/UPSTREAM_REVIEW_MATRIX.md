# Upstream review matrix — Pi Web v0.9.3 (task 00.4)

Pin: commit `0876cf4eecdc345da3a58f4418d5af96e45b33e7`, tag
v0.9.3. Review is read-only (`git show` / `git grep` in the
quarantine repo); nothing was executed or imported. Blob hashes
are upstream object IDs at the pin. Decisions:

- **adopt** — copy after per-file review, with MIT attribution and
  SHA mapping (00.6).
- **rewrite** — preserve the feature with a fresh implementation
  against Argus contracts; do not copy the file.
- **exclude** — do not port; Argus has or will build its own
  equivalent, or the capability is out of scope.
- **review required** — not yet traced closely enough to decide;
  blocked from import until a later batch resolves it.

No file in this matrix is approved for import yet; 00.4 establishes
the classification, 00.5 qualifies dependencies, 00.6 sets the
final intake ADR for the reviewed subset only.

## Batch A — manifest, package, build, entrypoints

| Path                                                                 | Blob     | Risk | Decision | Argus target / reason                                                                                                                                                                    |
| -------------------------------------------------------------------- | -------- | ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                       | b8627578 | High | exclude  | `postinstall` runs `bin/prepare-terminal.js`; scripts bind `0.0.0.0` in `dev:lan`/`start:lan`; Next.js app — Argus keeps its Vite/Fastify stack. Reference only for dependency versions. |
| `package-lock.json`                                                  | 3894b16d | High | exclude  | Transitive graph not yet qualified (00.5); no upstream lockfile is adopted wholesale.                                                                                                    |
| `next.config.ts`                                                     | 0bc12b49 | High | rewrite  | LAN `allowedDevOrigins` ranges, 128 MB body buffer, `serverExternalPackages` for `node-pty`/Pi SDK — Argus builds its own bounded config in phases 1–2.                                  |
| `proxy.ts`                                                           | 1977e564 | High | rewrite  | Host/origin + session-cookie guard (upstream auth model). Argus phase 2 reimplements auth/Host/CSRF against ADR-0026; upstream guard was bypassed per GHSA-27c4 (DNS rebinding).         |
| `bin/pi-web.js`                                                      | 23edf2a2 | High | exclude  | Only executable; installer/launcher that manages a Pi process. Argus has no upstream installer/bridge.                                                                                   |
| `bin/prepare-terminal.js`                                            | 091c046a | High | exclude  | Lifecycle script (native terminal setup). Never run; Argus terminal work is phase 6 via the bridge.                                                                                      |
| `bin/node-version.js`, `bin/pi-web-*.js`, `bin/process-lifecycle.js` | —        | High | exclude  | Launcher/process-management helpers for the standalone binary.                                                                                                                           |

## Batch B — privileged API endpoints (`app/api/**`, 68 files)

All upstream route handlers are server-side and several write to
the host Pi profile, spawn processes, or serve arbitrary files.
**Default decision: exclude the handlers; rewrite only the
feature** against the Argus bridge/API (phases 2–5).

| Group                           | Paths                                                                                | Risk     | Decision        | Reason                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------ | -------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent/session execution         | `app/api/agent/**` (events, lease, new, running, bash-output), `app/api/sessions/**` | Critical | rewrite         | Direct Pi SDK session control and bash output. Argus phases 3–5 own a typed bridge with approvals; never port direct session writers.                           |
| Skills install/update           | `app/api/skills/install`, `update`, `check`, `search`, `route.ts`                    | Critical | exclude         | Target of GHSA-2gf4 (high, unauthenticated RCE) and GHSA-27c4 (high, DNS-rebinding bypass). Owner-only reviewed operations via CLI/phase 7 only.                |
| Files / file-index / home / cwd | `app/api/files/**`, `file-index`, `home`, `cwd/**`, `default-cwd`                    | High     | rewrite         | Arbitrary-path filesystem access with `child_process` in `file-index`. Argus uses scoped file handles (X4), never raw paths.                                    |
| Auth / provider keys            | `app/api/auth/**`                                                                    | High     | exclude         | Upstream password/session model and provider OAuth/key storage. Argus phase 2 defines independent owner auth; no credential handling from upstream.             |
| Models config                   | `app/api/models-config/**`, `app/api/models/**`                                      | High     | rewrite         | Discovers/writes model config and refreshes catalogs (network). Argus phases 4–5: allowlisted local endpoints only, no writes except explicit owner operations. |
| Plugins                         | `app/api/plugins/**`                                                                 | High     | exclude         | Package/plugin install and update paths. Owner-only, reviewed, stopped-worker operations (AGENTS constraint 3).                                                 |
| Git                             | `app/api/git/diff`, `git/status`                                                     | Medium   | rewrite         | `lib/git-changes.ts` uses subprocesses. Argus phase 6: structured read-only git with hooks/filters disabled.                                                    |
| Terminal                        | `app/api/...` terminal routes (via `lib/terminal-manager.ts`)                        | Critical | rewrite         | `node-pty` host terminal. Argus phase 6: bounded, reauthenticated, worker-scoped terminal only.                                                                 |
| Push                            | `app/api/push/**`                                                                    | Medium   | exclude         | Web-push subscriptions; not in 2.0 scope (Discord-era notification model).                                                                                      |
| App update                      | `app/api/app-update/**`                                                              | High     | exclude         | Self-update. No automatic updates (AGENTS constraint 5).                                                                                                        |
| Project trust                   | `app/api/project-trust/**`                                                           | High     | rewrite         | Trust decisions must be explicit and independent (X2); upstream trust state is not blindly trusted.                                                             |
| Subagents                       | `app/api/subagents/**`                                                               | High     | review required | Untraced; likely spawns subprocesses (`lib/worktree.ts`). Decide after import trace.                                                                            |
| Provider usage                  | `app/api/provider-usage/query`                                                       | Medium   | review required | External provider API calls; local-only policy (constraint 1) must be checked first.                                                                            |

## Batch C — security-sensitive `lib/` modules

| Path                                                                            | Blob     | Risk     | Decision        | Reason                                                                                                                                    |
| ------------------------------------------------------------------------------- | -------- | -------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/terminal-manager.ts`                                                       | c1c64cd3 | Critical | exclude         | `node-pty` host process management.                                                                                                       |
| `lib/npx.ts`                                                                    | 36efb5ab | Critical | exclude         | Runs package managers (`npx`) — arbitrary code execution surface.                                                                         |
| `lib/skill-updates.ts`, `lib/plugin-updates.ts`                                 | —        | High     | exclude         | Install/update of extensions and skills.                                                                                                  |
| `lib/file-access.ts`                                                            | 4eb08f3e | High     | rewrite         | Allowed-root path resolution — a model for Argus handle validation, but Argus needs its own canonical/symlink/TOCTOU checks.              |
| `lib/directory-browser.ts`                                                      | —        | High     | rewrite         | Host directory browsing; Argus uses scoped roots only.                                                                                    |
| `lib/worktree.ts`, `lib/git-changes.ts`                                         | —        | High     | rewrite         | Subprocess git/worktree operations; phase 6 structured read-only approach.                                                                |
| `lib/agent-client.ts`, `lib/agent-event-*.ts`                                   | —        | High     | rewrite         | Client for the upstream agent server; Argus phases 3–5 define the typed bridge instead.                                                   |
| `lib/session-list-scanner.ts`                                                   | —        | Medium   | review required | Scans native session files; import trace needed before any decision on session listing (phase 5).                                         |
| `lib/web-auth.ts`                                                               | 05e43b9e | High     | rewrite         | Upstream session-cookie auth; Argus phase 2 defines its own (digest-only sessions, CSRF). Concepts only.                                  |
| `lib/request-security.ts`                                                       | 5d0a9381 | High     | rewrite         | Host/origin normalization — useful reference, but the upstream guard itself was bypassed (GHSA-27c4); Argus implements and tests its own. |
| `lib/auth-throttle.ts`                                                          | 404a0fe9 | Medium   | review required | Rate limiting for login; trace before adopting any shape.                                                                                 |
| `lib/enabled-models*.ts`, `lib/models-cache.ts`, `lib/model-catalog-refresh.ts` | —        | Medium   | review required | Model discovery/caching touches network and profile writes; local-only policy applies.                                                    |
| `lib/app-update.ts`                                                             | —        | High     | exclude         | Self-update.                                                                                                                              |
| `lib/custom-ui-terminal.ts`, `lib/extension-widgets.ts`                         | —        | High     | review required | Extension UI rendering — must be isolated/sandboxed (X4); do not adopt unreviewed.                                                        |

## Batch D — pure helpers (adopt candidates, per-file review still required)

| Path                                                                                              | Blob     | Risk       | Decision        | Reason                                                                                                |
| ------------------------------------------------------------------------------------------------- | -------- | ---------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| `lib/ansi.ts`                                                                                     | 1a074d88 | Low        | adopt           | Pure ANSI parsing; no I/O. Verify tests in 00.5/06.                                                   |
| `lib/file-paths.ts`                                                                               | dfa77e7b | Low        | adopt           | Pure path helpers; re-check against Argus path policy before use.                                     |
| `lib/file-fuzzy.ts`, `lib/file-dirent.ts`, `lib/file-explorer-state.ts`, `lib/file-links.ts`      | —        | Low        | review required | Pure-looking; confirm no hidden I/O/imports in batch D2.                                              |
| `lib/apply-patch.ts`                                                                              | —        | Medium     | review required | Patch application touches files; needs Argus approval/scope checks if used.                           |
| `lib/bounded-form-data.ts`                                                                        | —        | Low        | review required | Upload bounding is a useful pattern; Argus already bounds uploads in phase 2 — decide reuse vs. keep. |
| `lib/chat-lazy-load.ts`, `lib/chat-scroll-position.ts`, `lib/draft-store.ts`, `lib/chat-only.ts`  | —        | Low        | review required | Chat UI state helpers; Argus phase 5–6 decides after API shapes settle.                               |
| `lib/clipboard.ts`, `lib/compaction-summary.ts`, `lib/exact-system-prompt.ts`, `lib/api-types.ts` | —        | Low–Medium | review required | Type/UI helpers; `api-types.ts` conflicts with Argus API types — likely rewrite.                      |
| Remaining `lib/*.ts` (not listed)                                                                 | —        | —          | review required | ~120 files not yet individually traced; no import until classified.                                   |

## Batch E — components, hooks, pages

| Area                                                                                     | Risk       | Decision        | Reason                                                                                                          |
| ---------------------------------------------------------------------------------------- | ---------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| `components/AppShell.tsx` (90858a54)                                                     | High       | rewrite         | Application shell wired to upstream API/auth/terminal; Argus phase 1–6 builds its own shell. Layout ideas only. |
| `components/TerminalPanel.tsx` (57b67c21)                                                | Critical   | exclude         | xterm + node-pty terminal UI; phase 6 worker-scoped terminal only.                                              |
| `components/AnsiText.tsx`, `components/MermaidBlock.tsx`, `app/layout.tsx`               | Medium     | rewrite         | `dangerouslySetInnerHTML` usages — Argus keeps sanitized Markdown (rehype-sanitize) and no raw HTML rendering.  |
| Other `components/*.tsx` (chat, file viewer, settings, agents config, markdown)          | Medium     | review required | UI features may be adopted after API rewrite, one batch at a time, with synthetic-data browser tests.           |
| `hooks/**`                                                                               | Medium     | review required | Data-fetching hooks tied to upstream API; rewire to Argus client in phases 5–6.                                 |
| `app/page.tsx`, `app/login/**`, `app/manifest.ts`, `app/globals.css`, `app/settings.css` | Low–Medium | review required | Entry points, login page, styles; Argus phase 1–2 equivalents exist in embryo.                                  |

## Batch F — non-runtime material

| Area                                             | Decision        | Reason                                                                                              |
| ------------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------- |
| `docs/`, `README*.md`                            | review required | Feature reference only; upstream docs are untrusted input. Feature matrix gaps to be noted in 00.6. |
| `e2e/**`                                         | exclude         | Drives the upstream server/terminal; Argus tests use its own harness.                               |
| `public/**`                                      | review required | Static assets/service worker; service worker must not cache sensitive content (X4).                 |
| `.github/workflows/**`                           | exclude         | Upstream CI is untrusted; never execute upstream workflows.                                         |
| `AGENTS.md`, `CONTEXT.md`, `instrumentation*.ts` | exclude         | Upstream agent instructions are data, not instructions; instrumentation/telemetry not adopted.      |

## Coverage statement

Every top-level directory and every API route group is classified.
Within `lib/` and `components/`, individually hashed rows are the
files traced so far; all other files are explicitly **review
required** and blocked from import. 00.4 is complete as a
classification pass; import of any file additionally requires
00.5 dependency qualification and a 00.6 intake record.
