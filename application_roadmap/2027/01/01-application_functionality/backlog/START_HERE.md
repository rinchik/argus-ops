# Argus Ops · Ordered implementation backlog

Read [the audit](../progress/phases/PHASE_A_IMPLEMENTATION.md) and [development plan](../plans/DEVELOPMENT_PLAN.md). Start with the first open item. Work through independent items if a live check is blocked. [Copy-ready prompt](ARGUS_PROMPT.md).

## D0 · P0 · Local deployment and topology · A01

- [ ] Reproduce with `./scripts/verify.sh -- npm run test -- test/bridge-topology.test.ts test/verify-isolation.test.ts test/worker-mount-policy.test.ts`. Compare base and native Compose using synthetic values. Inspect the API's new publish network and existing native frontend network together. Preserve concurrent owner changes. Keep one deliberate publication path and strict separation of the internal networks. Check each service's actual membership, mounts and ports, including negative cases. Correct the test helper that consumes sibling services. Do not merely relax line 38.
- [ ] Keep default 8090 and the intended local 127.0.0.1:18090 deployment, Host validation, internal mTLS and private worker/relay/gateway. Do not overwrite an independently changed owner binding or configure remote access. If it conflicts with local acceptance, record the conflict and continue isolated work. Verify local health, served bundle, browser ownership and persistence after an authorized native-overlay recreation.

## D1 · P0 · Prevent unintended actions · A02–A03

- [ ] Use two tabs, two synthetic tasks and two pending approvals. Resolve the originating session and task from trusted state. Only show actionable requests in the right context with a reviewable sanitized target and action. No stale decision after navigation, expiry, Stop, reconnect or a late poll. Surface failure, prevent double decisions and keep one durable effect per approval. Test deny, late approval after 35 seconds and cancellation. Keep pending-only reads and existing expiry checks.
- [ ] Resize a synthetic PTY with a half-typed line and a foreground stdin reader. Assert zero injected bytes, no submission, correct dimensions and preserved echo. Use out-of-band PTY sizing or report unsupported resize. Honor caller cancellation and deadline together. Verify output cursor, reconnect, tabs, close and profile release without input replay.

## D2 · P0 · One accepted task and one completion · A04–A06, A09

- [ ] Add a hook-level counter test for agent_start → agent_end → prompt_done → agent_settled. Exercise lone settlement, duplicate and stale frames, partial error, Stop, genuine retry, extension continuation, queued follow-up and reconnect. Emit one completion per logical stage and measure redundant history/state calls. Keep real queue and Bash state distinct from unavailable state.
- [ ] Test oversize, invalid image bytes, failed second upload, dropped upload connection and malformed response before task POST. Restore the right text, images, focus and actionable error once. After ambiguous task POST, reconcile the same key even if already complete. Never blind-resend. Check intentional repeats, 400/409, concurrent Enter/click and model/provider/effort/attachment differences.
- [ ] In a deterministic browser fixture hold the poll and delay the answer with an unrelated marker visible. Correlate each accepted task, run, assistant-role message and saved entry. Measure terminal delivery to a typed draft with visible enabled Send. Send the second distinct turn immediately. Verify both assistant texts by role after reload. Fail on unexpected HTTP/page/console errors. Include negative controls for prompt-only markers and two answers on one turn. Run fresh and resumed in Chromium and Firefox at both widths.

## D3 · P1 · Find, read and preserve conversations · A07–A08

- [ ] Page beyond 200 and 1,000 sessions, open an older deep link, search and jump, then reopen after rename/archive/fork. Keep stable refs and selected leaf. Exercise missing, transient, archived and delayed-save states. Preserve independent drafts and scroll across project, tab and Back navigation.
- [ ] Test missing, empty, repeated and capped history pages with hasMore set. Never report incomplete search as exhaustive or download partial JSON as complete. Pin the selected branch across pages. Label branch scope, support full-session discovery and reachable results beyond 50. Keep reasoning and credentials out of export. Test sibling branches, compaction, draft return and zero downloads on open.
- [ ] Reuse prior Chromium desktop happy paths. Complete other lanes for title, history and image-only/captioned input. Check automatic local title choice, single call, no extra turn, stale preferences, timeout, manual rename and A→B navigation. Verify real image blocks, unsupported model and retry without invented text.

## D4 · P0 · Long conversations and usage · R.25–R.27

- [ ] Follow [long chat recovery](../../../../2026/12/04-chat_reliability_recovery/backlog/LONG_CHAT_RECOVERY.md). Measure history discovery/parse calls, bytes, paint, Stop, first useful answer, provider rounds, cache and active context at turns 1, 5, 15 and 30. Remove confirmed duplication, bound tool reinjection and stop equivalent deterministic failures. Preserve retrieval, paired tool results and genuine corrections.
- [ ] Demonstrate two automatic fixture compactions, smaller-model switching, failed and slow manual compaction, Stop, reconnect, retained early fact and later correction. Verify one actual deployed threshold when available. Respect disabled settings and explicit overrides. Keep model/effort, reasoning visibility, usage totals and unknown counters accurate.

## D5 · P0 · SSH, Pi-hole, memory and tools · R.16–R.24

- [ ] Finish [SSH recovery](../../../../2026/12/04-chat_reliability_recovery/backlog/SSH_RECOVERY.md) with selected alias refresh, changed trust, timeout, bounded output, cancellation and no effect replay. Verify one approved Dell read contacts only the intended alias, returns inline and persists.
- [ ] Follow [operational recovery](../../../../2026/12/04-chat_reliability_recovery/backlog/OPERATIONAL_RECOVERY.md). Ask “Give me the latest 10 blocked queries in Pi-hole” without naming the skill. Correlate productive calls and actual results, verify order and count up to ten against returned data, final answer and reload. Diagnose the prior 240-second delay without disclosing queries or credentials. Check whoami, keyword memory, offline semantic capability, dialogs, tool results and errors.

## D6 · P1 · Workspace and controls · R.11–R.14

- [ ] Walk the [feature inventory](../../../../2026/12/03-pi_web_ui_port/plans/PI_WEB_FEATURE_MAP.md) using [parity scenarios](../../../../2026/12/04-chat_reliability_recovery/backlog/PI_CLI_PARITY_RECOVERY.md). Check streaming, formatting, diagrams, links, copy, minimap, thinking/tool visibility, shortcuts, slash commands, mentions, IME, paste, touch and both phone menus. Confirm Stop is discoverable.
- [ ] Use a disposable project for explorer CRUD, search, uploads, downloads, media isolation and stale tabs. Verify Git status/diff/branches independently, clear stale project data, test worktree actions and read-only errors. Check out-of-order memory search and append-once behavior on synthetic records.
- [ ] Use scoped Settings tabs on desktop and the section picker on phones. Verify General, Models, Skills, Agents and Plugins, keyboard/focus, language, theme, notifications and audio. Compare visible actions with installed capabilities, keep CLI-only operations clearly identified.

## D7 · P1 · Operations and observability · A10

- [ ] Replace obsolete Discord submission guidance while retaining historical sources. Reproduce Firefox Overview → Tasks with sanitized error categories. Exercise filters from page two, dates, pagination, empty/error/retry and direct URLs. Keep Ops navigation and retry available on partial failure.
- [ ] Match task, conversation and execution details to seeded rows. Reconcile audit, analytics, resource inventory, overview and metrics with mixed successes, retries, unknown usage and failures. Verify stream recovery, redaction, legacy rows, media and restart durability.

## D8 · Release and handoff

- [ ] Verify affected checks and `./scripts/verify.sh` at the final runtime revision. Use native Compose overlay for deployment, no concurrent CLI access. Verify served assets, local-only access, real fresh turn, reload, next turn, restart and safe interruption recovery. Preserve owner history. Report exact unresolved items, verified environment and rollback/migration impact. Commit locally, do not push.
