# A · Application functionality audit · 2027-01-01

## Scope and evidence

Reviewed the deployed Pi Web shell, all seven Operations routes, three detail routes, the browser transport, Fastify routes and corresponding worker/service boundaries. The inventory below covers functional areas. A rendered screen proves only the recorded interaction. No production writes, prompts, approval decisions, terminal input, remote commands, settings changes or ownership transfers were attempted.

- **Live at c541abf** — Docker reported healthy on loopback 18090, bundle `index-CCVRypTw.js`. Disposable Compose Playwright 1.52.0, Chromium and Firefox at 1440×900 and 390×844 with touch at phone width. Fresh browser contexts, no owner text recorded. Opened Overview, Tasks, Conversations, Executions, Audit, Analytics and Resources by route, waited for headings and successful matching API responses, clicked the first task, conversation and execution detail links and observed their API responses. All 40 checks returned data endpoints successfully, with no observed HTTP errors or document horizontal overflow. Firefox logged one error in each Overview → Tasks navigation window. Cause unresolved. The probe did not retain raw messages or assert record accuracy, filter behavior or inner scroll areas.
- **Partial shell** — composer visible at /chat in three contexts. Chromium desktop timed out waiting for it without explicitly choosing New chat. Settings opened in the other three, General selected in Firefox desktop. The initial probe used ambiguous buttons and missed the phone section picker. This does not establish a broken Settings panel. The corrected New chat and scoped Settings run could no longer reach loopback after recreation.
- **Isolated at c541abf** — `./scripts/verify.sh` exited 0. Web 97, worker 185, relay 21 and egress 16 tests passed, alongside control-plane checks and builds. Web lint reported 72 warnings including the send callback dependency at useAgentSession.ts:2004. Integration tests are disabled in this gate. No browser workflow gets credit from a green unit suite.
- **Concurrent change** — HEAD advanced to b1de0fb during review. Only compose.yaml changed, adding the API's publish network. Docker then reported healthy with 18090 on a LAN interface only. Loopback health failed to connect. Network membership and host bind selection are separate. The commit preserves the loopback default. No inference about external reachability or authentication was made. No deployment changes by this audit.
- **Isolated at b1de0fb** — 16 passed, 1 failed across bridge-topology, verify-isolation and worker-mount-policy. The exact bridge-only assertion at test/bridge-topology.test.ts:38 conflicts with bridge plus publish. The helper also scans beyond sibling services. This is a reproducible test/configuration disagreement, not evidence that the worker is publicly reachable.
- **Prior** — [settlement and Pi-hole evidence](../../../../../2026/12/04-chat_reliability_recovery/progress/phases/PHASE_R_SETTLEMENT_PIHOLE.md) covers a different run. Keep its observed outcomes with the qualifications below.

## Findings by impact

Paths below are relative to the repository. Browser components, hooks and lib paths are under `web/src/pi-web/`. Source findings describe reachable code paths. They have not all been reproduced live.

| ID  | Evidence and consequence                                                                                                                                                                                                                                                                                                                                                                                                                 | Work  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| A01 | Live loopback lost during recreation. The local no-login design depends on the loopback binding. Check effective publication before calling the deployment accepted.                                                                                                                                                                                                                                                                     | D0    |
| A02 | `hooks/usePendingApprovals.ts` polls the global pending list. `ChatWindow.tsx:1893` maps it without session/task filtering. ApprovalBanner omits task identity, clips non-command arguments and drops the decision promise at the caller. A request can appear over another conversation, with no inline decision failure. Backend expiry checks and pending-only query already exist. No evidence of a server authorization bypass.     | D1    |
| A03 | `worker/src/terminal.ts:142` writes an stty command and newline into the same input stream as user keystrokes on resize. A partially typed line or foreground program can receive it. `lib/terminal-client.ts:43` replaces the caller's abort signal with a timeout.                                                                                                                                                                     | D1    |
| A04 | `hooks/useAgentSession.ts:1539–1583` invokes onAgentEnd via notifyPromptStage on prompt_done. With an active agent, agent_settled then sees pending cleared, local notified false and wasRunning true, and invokes it again. ChatWindow wraps sound, AppShell refreshes and may notify. This is a duplicate callback path, not proof of duplicate tasks. Each terminal stage also requests a history load. Measure actual deduplication. | D2    |
| A05 | `lib/agent-client.ts:43–88` marks upload HTTP rejection and missing ID as definite. The size guard omits accepted=false and upload network, decode or JSON errors fall into the uncertain catch. The hook sets promptRequestStarted before upload and returns before restoreSubmission at lines 1955–1967. A send can disappear without a task.                                                                                          | D2    |
| A06 | `scripts/settlement-browser-verify.mjs:126–199` samples busy every 250 ms, checks hidden Stop, counts assistant rows in aggregate and searches reload text that includes both prompts. HTTP errors alone do not fail it. Prior 4–116 ms is observed idle to hidden Stop, not event to usable Send. No held poll, stale replay or interruption proof.                                                                                     | D2    |
| A07 | `argus-api.ts:178–194` forces hasMore=false after a missing, empty or repeated cursor or page cap. FullHistoryViewer uses this result for search and export. A partial file can look complete. Search collects the chosen branch into memory and exposes only the first 50 matches.                                                                                                                                                      | D3    |
| A08 | Sidebar calls listNativeSessions with offset 0 and default 200. Search maps matches through at most 1,000 catalog rows in both `src/api/routes/native-sessions.ts` and the client. Older items can disappear. History requests call refreshDiscovered per page.                                                                                                                                                                          | D3/D4 |
| A09 | `argus-api.ts:710–724` hardcodes Bash idle and steering empty, and displays other durable queued tasks as follow-ups. Pi's internal queue is a separate state. `worker/src/pi-rpc.ts` already handles inactive state/stats passively and scopes cached commands by cwd.                                                                                                                                                                  | D2/D4 |
| A10 | `web/src/pages/Tasks.tsx:48,92` directs users to retired Discord. Search/date inputs change the query before Apply resets offset. `OpsView.tsx` returns early on error, hiding Refresh and links. GitView loads three reads together and retains prior data on failure. MemoryView has no guard against late search results.                                                                                                             | D6/D7 |

## Functional coverage and residual checks

| Surface                             | Evidence retained                                                                                                                                          | Still to exercise                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access, profile, persistence        | Live publication change. Isolated ownership, migrations, fencing, recovery and bridge suites in gate                                                       | Post-recreation local access, journal alignment, interrupted handoff and real CLI continuity under exclusive ownership                               |
| Projects, navigation, tabs          | App.tsx routes and AppShell, SessionSidebar code. A08                                                                                                      | Large catalogs, direct links, reopen, project switch, history navigation, independent drafts, scroll, archive and fork                               |
| Chat, Stop, queues, streaming       | Prior two sends on each browser/width. A04–06, A09                                                                                                         | Pinned task, reconnect, compaction, tool and thinking order, rejected drafts, IME, stale events, accessible Stop and notifications                   |
| Title, history, media               | Prior Chromium desktop title persisted after one transient task 503, history opened without download, explicit export and image-only send. A07             | Remaining three lanes, branch scope, export completeness, rename races, actual vision input and retry                                                |
| Local models, usage, performance    | Model inventory prior, worker message-end usage path present                                                                                               | Provider identity, effort switches, cache counters, matched 30 turns, two compactions and one actual threshold                                       |
| Authorizations, extension UI, tools | Pending-only API and expiry SQL present. A02                                                                                                               | Two sessions, slow decisions, Stop, dialogs, exact effects, safe previews and replay                                                                 |
| Pi-hole, SSH, memory                | Prior natural skill returned timestamps in four tool results, cancelled at 240 s. SSH refresh synthetic only. MemoryView fetches full record before append | Ten saved results, selected SSH alias after recreation, keyword recall, semantic availability, append once on fixtures                               |
| Explorer, Git, worktrees, terminal  | Typed native routes, worker file/git/PTY services and isolated tests. A03, A10                                                                             | Scoped upload/download, previews, read-only denials, diff failures, worktree lifecycle, resize, reconnect and release                                |
| Settings and presentation           | Partial shell above. General, Models, Skills, Agents, Plugins exist. Several skill/plugin handlers explicitly defer to CLI                                 | Verify visible controls reflect capability, preference persistence, locale, accessibility, theme, keyboard, touch, audio, model and resource actions |
| Operations, audit, analytics        | 40 live route/API observations above. A10                                                                                                                  | Filters, paging, empty/error states, exact detail identity, reconnect, Firefox error, redaction, usage and preserved history                         |
| Runtime and diagnostics             | Full isolated gate. No actual infrastructure probes                                                                                                        | Worker/relay interruption without effect replay, restricted egress, logs, observability, build identity and rollback                                 |

## Handoff

Audit and roadmap only. No schema or application changes. New files live in this track, with entry links in the repository and recovery docs. Use the local Git history for the documentation commit. Continue with [D1](../../backlog/START_HERE.md). Keep deployment findings separate from browser failures.

## D0 · Deployment recovery

Resolved after the audit. The API had been recreated with the base Compose file alone. The native worker, relay and egress were still present. A synthetic responder reproduced empty replies on the Mac LAN bind from both the Mac and Dell, while the loopback control succeeded. The underlying Docker LAN issue remains. No Docker settings changed.

- Argus commit `d74a66a` updates compose.native.yaml, docs/deployment.md, scripts/check-native-config.sh and test/bridge-topology.test.ts. Native Compose overrides the legacy port and networks, and explicitly selects API settings. Pi-hole credentials remain on the worker. Recreated only the API with its existing native image and volumes. No migration or profile transfer.
- Synthetic config check passed, focused topology, mount and isolation cases passed 17/17, and the full `./scripts/verify.sh` passed after correcting a lint error. Live loopback health and overview returned 200. Unknown Host returned 421. Browser retained ownership. Bundle `index-CCVRypTw.js`.
- The owner authorized a separate home-LAN route. Pi-hole now points to Caddy. The homelab-infra change `84b09c3` restricts direct peers to the approved home subnet and uses a private Unix socket over one operator SSH connection. The active API allowlist includes the Caddy hostname. Verified trusted HTTPS for the UI, health, overview, profile and native models, three stream snapshots and 403 for a non-LAN peer. No live inference or SSH key changes.
- The connection is session-based. After disconnect or reboot use the homelab-infra Caddy README. Local service does not depend on SSH. No automatic restart service was installed. Keep this separate from worker SSH tools. Next task is D1.

## Direct access and Glimmer review

2027-01-01. Supersedes the temporary SSH instructions above. The operator disabled macOS “Block all incoming connections” while leaving the firewall enabled. An identical isolated probe on the same address and ports changed from empty replies to 200 from the Dell and Mac. Loopback stayed healthy. This corrects the earlier attribution to a Docker defect. The temporary SSH connection had ended and Caddy was returning 502.

The direct listener in src/api/caddy.ts and src/app.ts reuses Fastify routing. The optional compose.caddy.yaml overlay publishes only mTLS on the Mac LAN address. Caddy commit 77f83d5 replaces the socket with direct HTTPS and keeps the home subnet restriction. The old socket was removed. Use all three files in AGENTS.md and follow [ADR-0031](../../../../../docs/decisions/ADR-0031-direct-caddy-ingress.md). Preserve the ignored certificate directories and native env. No database or profile migration.

Live evidence on the direct path includes successful Dell certificate authentication, rejection without a client certificate, HTTPS 200 on the shell, health, overview, profile and models, streaming snapshots and 403 from a non-LAN peer. A normal browser needs only the existing Caddy CA trust. No new chat, tool action or approval decision was issued during this review.

### Glimmer commits acf9380 through 19f5c6f

These 11 commits are implementation evidence. No corresponding D1–D8 live acceptance note was present. Keep the following improvements and close the remaining cases.

- **D1 approvals** — the browser sends row.ref via ChatWindow. The API hands it directly to Store.listPendingApprovalsForSession, which compares native session IDs. Test fixtures use the same string for both and miss the mismatch. Resolve refs to native IDs, deny unknown or archived refs and test distinct values. The hook must avoid the global list on null session and discard stale decision-error refreshes after navigation. Keep the global diagnostic count independent.
- **D1 terminal** — the new control fd and ioctl remove resize text from stdin. The Python helper discards child exit status and the cleanup timer can delete a replacement with the same ID. Test nonzero exit, foreground programs, short writes and reopen.
- **D2** — the notifier now deduplicates adjacent completions and the upload client handles rejection before submission. The notifier unit tests do not exercise React or a delayed older run. The browser verifier delays all active-task reads by 1.5 s, including its own clock, and still measures Stop hiding. Hold only app reconciliation in a fixture and timestamp the matching terminal frame through usable Send. Confirm task identity, user/assistant pairing and no cross-session settlement.
- **D3–D4** — preserve incomplete-export detection, additional pages and the short discovery cache. Check the 10,000-session cap, missing leaf pin on subsequent default-branch pages, discovery invalidation and cost of repeated catalog reads. A 60-second new_session wait alone is no latency proof. Matched 30-turn and compaction evidence remains open.
- **D5** — the shipped worker has no jq executable. Its new auto-allow logic accepts filters beyond safe field projection and is reachable for non-piped calls. Do not expand tool access. Prefer the existing skill's bounded output. The live probe searches the whole transcript for “blocked”, including the question, and busySeen remains true on timeout. Require a completed matching task, successful tool call, real results and final assistant answer. Never print raw console text or infrastructure output.
- **D6–D8** — retain Ops partial availability, corrected Tasks guidance and Git/Memory changes. Remove the obsolete native token UI added by f076c02. Preserve CLI-only maintenance, verify all browser lanes, and record actual control outcomes. Native access must work with a clean browser profile. Next work is D1.

### Validation and next task

Argus a65b686 and 77b5b09. Synthetic scripts/check-native-config.sh and 13 focused tests passed. The full gate initially found formatting in gate.ts and d5-live-probe.mjs, then an undeclared localStorage in the token injector. Formatted both files and removed token injection from the native verifier. Final ./scripts/verify.sh passed 687 tests (355 control, 107 web, 188 worker, 21 relay, 16 egress) and builds. Existing lint warnings remain. After Docker Desktop restart, all four services returned automatically, both overview endpoints passed, the profile owner was browser, models loaded and three stream updates arrived over HTTPS. No tunnel was present. D1 approval mismatch and the worker policy review remain open.

## Correction pass 2027-01-02 (from HEAD 1b33033)

Defects from the Glimmer review fixed and verified; networking
untouched (loopback + direct mTLS Caddy, all three Compose files).

- **D1 approvals (71268c6)** — `/v1/approvals?session=` resolves
  the opaque ref via `getNativeSessionByRef` to `native_id`;
  unknown/archived refs return empty. Hook never polls the
  unfiltered list for a null session and only re-polls after a
  failed decision while that session is still visible. Tests use
  distinct ref/native values (`ref-alpha-001` vs `native-uuid-a`).
- **D1 terminal (bd5c225)** — `terminal-pty.py` reaps the child
  and returns its real exit code (128+signal), `write_all` on
  both directions, control EOF no longer ends the session.
  `TerminalManager` timers are identity-guarded; `open()` supersedes
  a retained exited record. Tests: `exit 3` reported exactly,
  reopen after exit, 120k output.
- **D5 jq (3e061ca)** — jq auto-allow removed from the gate.
  Deployed worker confirmed `jq: ABSENT`; every jq form now needs
  an exact grant. Skill bounded output is the reviewed source.
- **Token UI (6306a93)** — pi-web `storedAuthHeaders`, all direct
  fetch injections and the Settings token control removed; legacy
  dashboard client untouched. Clean browser profile required no
  credentials in all live lanes below.
- **D2 settlement (f8e7c80)** — notifier is a bounded set of
  notified run ids (delayed older run cannot re-notify). Verifier
  measures Stop-hidden → Send-enabled for a typed draft and fails
  on HTTP ≥400. Live: all four lanes (Chromium/Firefox ×
  desktop/phone) PASS — exactly one user + one assistant entry
  per turn, Send enabled 8–9ms after Stop hides, counts
  unchanged after reload.
- **D5 Pi-hole (9bc0c25)** — probe parses tool-role JSON, requires
  GRAVITY rows, checks the final assistant answer renders the
  first 10 domains in tool order, re-checks after reload. Live:
  `blockedRows=10`, `rendered=10 wanted=10`, persists. Dell
  (uptime in tool results) and whoami (worker output) also PASS.
  Turn wall-clock remains 239–270s (multiple inference rounds on
  the 30B model), not approval stalls.
- **D3 catalog (6372d37)** — client pages past 10,000 sessions;
  engine create/fork refresh discovery before viewing the row.
- **Gate** — `./scripts/verify.sh` exit 0: 691 tests (355 control,
  109 web, 190 worker, 21 relay, 16 egress) + builds. Deployed
  via all three Compose files; loopback health/overview 200,
  HTTPS overview 200. Worker `jq` confirmed absent.

## Review of correction pass b4fa612

The 10 commits following 1b33033 correct the earlier 11-commit implementation. Preserve the fixes above. The 691-test gate, four browser lanes and live skill results are Glimmer's recorded evidence. This review checked source and performed independent read-only connection tests.

**D0 closed.** The home-LAN browser uses HTTPS on Caddy port 443 without presenting a client certificate. The separate Dell-to-Mac connection on port 18443 requires Caddy's certificate. Direct requests from the Dell to the same endpoint with server verification enabled gave a TLS 1.3 certificate-required alert without the client identity and HTTP 200 with it. Both browser HTTPS and loopback overview returned 200. No ingress change is needed.

**Next work.** Start D4 with matched synthetic direct Pi and Argus measurements. Keep the remaining acceptance checks below open. Reuse earlier live evidence instead of repeating costly turns to diagnose test code.

- D1 resolves opaque refs correctly. In usePendingApprovals.ts, a slow poll can still replace a newer result for the same session or restore a decided row. Exercise reordered responses and A→B→A navigation with synthetic approvals. Confirm the PTY helper drains large final output before exit.
- D2 checks a typed draft after observing hidden Stop. The reported 8–9 ms measures the draft check after that observation. Both test and app active-task reads are delayed 1.5 seconds. Instrument the matching terminal frame and first visible enabled Send independently, hold only app reconciliation and inject a stale terminal after a newer send.
- D3 removed the 10,000-row cap. Verify forward progress on repeated catalog pages. Pin subsequent history pages to the first response's leaf when the active branch changes. Finish image-only and captioned input across missing browser lanes.
- D5 now checks ordered domains against GRAVITY tool data and persisted assistant history. This does not independently prove freshness across all blocked statuses or rendered rows. In scripts/d5-live-probe.mjs a failed active-task HTTP read returns null and can mark the run completed after busySeen. Require explicit busy false and the matching successful task, run and tool results. Include negative controls for failed reads and wrong calls. Verify final Dell and whoami answers separately from tool text.
- Finish memory keyword and semantic availability checks, Firefox Overview → Tasks diagnosis, control inventory and release evidence. No migration or deployment changes in this review.

## Owner priority after b4fa612

The [Glimmer prompt](../../backlog/ARGUS_PROMPT.md), backlog and development plan now put D3 session recovery and D6 workspace cleanup ahead of D4. The hook handles all history 404s together and Explorer defaults open. Actual file loss remains unconfirmed. This planning change leaves runtime and owner data untouched. Validate the recovery cases and layout in the prompt before resuming the D4 baseline.
