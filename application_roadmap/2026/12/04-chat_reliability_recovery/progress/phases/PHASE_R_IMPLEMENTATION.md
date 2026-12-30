# Chat reliability recovery — implementation

Baseline `88f5f12`; work landed in commits `59587b9`, `7334b44`,
`d9b6778`, `01b46f8`, `52f0720`, `8af630e`, `70c4f68`, `234df7b`,
`b1031db`, `5ba342f`, `581a9bc`, and `0f33aaa`.

## What changed and why

- **Exact model identity end to end (R.1/R.2).** Typed `provider`
  threaded through migration 15 (`tasks.provider`), store, task
  manager, Pi/native engines, bridge payload, relay, worker
  `WorkerTurn`, and the runner-protocol `submit` envelope. Model
  resolution is exact: explicit provider wins verbatim; otherwise
  exact catalog ID, then legacy `provider/id`, then default
  provider. Slash-containing IDs (e.g.
  `hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M`) are never re-split.
  The endpoint-filtered profile catalog is authoritative in worker
  `submitTurn` and the execution server; the legacy
  `EGRESS_ALLOWED_MODELS` list was removed from
  `compose.native.yaml`.
- **Task-pinned streaming and busy truth (R.1/R.3).** `native-stream`
  supports pinned `?task=` (waits for bridge run assignment, never
  attaches to another run) and checked `?run=`; events/snapshot
  carry `runId`/`taskId`. New `GET /v1/native-sessions/:ref/active-task`
  backs `fetchAgentState`, which now throws on a failed busy read
  instead of reporting idle. `submitRunForTask` and
  `activeNativeTask` store helpers added; the 50-row cap was removed
  from `latestSubmitRunForSession`.
- **Browser send/Stop/recovery (R.1/R.3).** First-turn prompts carry
  the displayed provider/model and thinking choice; subsequent turns
  carry the current model/thinking. The accepted `taskId` is captured
  and the SSE stream is pinned with `?task=`. Stop cancels the
  accepted task via `cancelNativeTask`, falling back to session abort
  only when no task exists. Missing native files set
  `sessionUnavailable` and show a recovery view with a New chat
  action; `AppShell`/`SessionSidebar` New chat fallbacks always work.
- **Idempotency (R.1).** Same key with a different ref/prompt
  returns 409; in-flight duplicate submits share one task creation.
- **Git errors distinguished (R.4).** `git_denied`, `git_not_found`,
  `git_not_a_repository` (200 empty result for approved non-repos),
  and `git_failed` instead of a collapsed error.
- **Reload model restore.** `fetchAgentState` read history with
  `limit: 1`, so no `model_change` was seen after reload; it now
  reads a full window.

## Validation

- `./scripts/verify.sh` — exit 0 (root 318, relay 51, worker 136,
  egress 17, runner-protocol 14 tests; format, lint, typecheck,
  build all pass).
- Deployed via `docker compose --env-file docker/native.env -f
compose.yaml -f compose.native.yaml --profile bridge up -d
--build`; health OK, fence epoch 13, browser ownership retained.
- Rendered-browser harness (`scripts/browser-verify.mjs`,
  `ARGUS_BROWSER_CHAT=1`, Playwright 1.52.0, pinned
  `playwright-core@1.52.0`): all checks PASS, desktop and mobile —
  shell, catalog (10 profile models), two distinct exact-reply
  turns, both replies persisted in native history, exact
  `model_change` provider/id, persistence after reload, mobile New
  chat composer, no console errors.
- Live manual verification also covered: orphan ref
  `ns_abxZll1PqgrVlF0JGEG8HUyb` recovery view, New chat from the
  orphan, LFM2.5 2.6B and 8B turns with persisted `model_change`
  entries, and reload-then-send.

## Residual risks / follow-ups

- Isolated fake-pi/browser scenarios (delayed stream crossing the
  15-second poll, controllable worker errors, Stop mid-run with a
  queued second turn, draft/attachment preservation across reload)
  were covered by unit tests and the deployed-app harness rather
  than a dedicated synthetic Compose fixture; add those fixtures
  before claiming R.5 fixture completeness.
- Steering while streaming remains Pi-native queueing; a steer
  sent before `agent_settled` is not a separate Argus task.
- Nothing was pushed.

## R.6–R.10 recovery completion (2026-12-30)

Work landed in commits `903241b`, `7e2a092`, `adf4ce7`, `4052737`,
`b49ef23`, `e78ff20`, `128b278`, `8e998ae`, `8f525a8`, `8bbb0d9`
(local only, not pushed).

- **Refresh crash (R.6/R.7).** Sparse-array holes from out-of-order
  `contentIndex` writes crashed rendering. Streaming reducer and
  `argus-event-source` now build blocks densely by `contentIndex`;
  worker forwards Pi `*_start`/`*_delta`/`*_end` with phases and
  correct `toolcall_end` identity; thinking level is applied after
  the model with the RPC `level` field; idle unpinned streams no
  longer replay finished runs.
- **Stop / Esc (R.8).** Bodyless cancel POSTs no longer send a JSON
  content type (was Fastify 500); empty JSON bodies map to 400.
  Stop is task-scoped, restores the active task id after refresh,
  honours Stop pressed before the submit acknowledgment, and
  approval waits release on cancel.
- **Startup restore (R.9).** Explicit refs resolve directly beyond
  the first list page (`GET /:ref` reconciles first); transient
  failures keep remembered sessions; first-turn history 404 while a
  task is busy attaches instead of showing recovery.
- **Firefox `file:///` (R.10).** Chat and file previews never emit
  raw `file:`/drive hrefs; local links use a placeholder opened
  through the scoped file API; unresolvable local links/images are
  inert.
- **Stream churn.** `AgentEventConnection` keeps an open connection
  for the same session instead of discarding it on every maintain.

### Validation (R.10)

- `./scripts/verify.sh` — exit 0 (322 + 66 + 137 + 17 + 14 tests).
- `scripts/recovery-browser-verify.mjs` against the deployed app
  (real Pi profile) in Chromium and Firefox: crashing session loads
  and reloads with history and no page errors, bare URL restores,
  exact-reply chat, Stop settles and composer stays usable, no raw
  `file:` URLs — **RECOVERY-VERIFY PASS**.
- Live thinking pipeline verified end to end via curl (182 thinking
  frames delivered). With the deployed Ollama model, Pi flushes
  thinking/text deltas in one burst at completion, so thinking is
  not visibly incremental for this provider; delivery is not lost.

Residual risk: owner-profile thinking streaming depends on the
provider emitting deltas incrementally; the Argus pipeline handles
both streaming and burst delivery.

## R.11–R.15 Pi CLI parity recovery (2026-12-30)

Work landed in commits `c25c7df` (R.11), `5d3e4b8` (R.14a),
`dd09aaf` (R.12), `f26da30` (R.13), `51119bc` (browser harness),
`f05d23a` (model recording), local only, not pushed.

- **R.11 thinking visibility.** Absent thinking preference now
  expands (Pi `hideThinkingBlock: false` default); only an explicit
  stored `false` hides it. Collapsed thinking blocks show only the
  label (no preview text in DOM or accessible name). `ProcessDetailsGroup`
  defaults to expanded and no longer collapses when a final answer
  appears. Thinking is transient-only (never stored in Argus).
- **R.14a durable session archive.** Migration 16
  (`native_sessions.archived_at`); `DELETE` is idempotent and
  records worker-confirmed archives; archived rows are hidden from
  lists and return 404 for detail/history/resume/fork/rename/title;
  busy sessions return 409; genuinely missing files return 404
  `session_file_missing`. Worker archive is idempotent
  (`alreadyArchived`), refuses Pi's active session, and discovery
  reports `archivedIds` for pre-fix reconciliation (only after
  successful discovery). Frontend delete guards double-submits
  and treats `404 session_archived` as complete.
- **R.12 every assistant round.** Worker forwards Pi
  `message_start`/`message_end` as `run.message_start`/
  `run.message_end`; the event source flushes accumulated blocks
  per message, so a second round no longer overwrites the first
  when Pi reuses `contentIndex`.
- **R.13 faithful history.** History projection carries provider,
  model, `stopReason`, `errorMessage`, and tool-result
  `toolCallId`/`toolName`/`isError`/`details`; the frontend maps
  Pi `arguments` to tool input and preserves termination state.
  Deferred-thinking fetch pages beyond the first history page.
- **Model recording.** `TaskManager` no longer overwrites the
  requested model with `getState().model` (the native engine
  supplies none); task/execution records now show the executing
  model.

### Validation (R.11–R.15)

- `./scripts/verify.sh` — exit 0 (326 root, 81 web, 139 worker,
  19 relay, 14 runner-protocol tests; format, lint, typecheck,
  build pass).
- `scripts/recovery-browser-verify.mjs` against the deployed
  native stack (real Pi profile, Playwright 1.52.0): **PASS** in
  Chromium desktop, Chromium mobile, and Firefox — assistant-role
  replies, no HTTP 5xx, Stop required (not skipped), supplied
  thinking expanded after settlement, reload history, mobile
  New chat.
- Live extra checks (fresh chats only, temp scripts removed):
  two turns in one chat survive reload; read-only `read` tool
  turn completes with the tool call visible; refresh during a
  long turn followed by Stop and a distinct next turn; model
  switch A→B→A (glimmer 30B → `lfm2.5:8b` → glimmer) with the
  switched model recorded on the task.

### Residual risks / follow-ups

- **Rendered synthetic-session deletion not yet verified.** The
  R.14a server contract is covered by 24 API/store tests and the
  frontend delete handler by unit tests, but no Chromium/Firefox
  run deleted a synthetic session in the browser. Do not delete
  owner sessions to close this; add a synthetic-fixture browser
  check instead.
- **R.14 control-by-control audit incomplete.** Fork, rename,
  export, and similar controls were not each re-exercised in the
  browser this session; prior phase evidence covers several.
- **Model/provider incompatibility surfaced, not fixed.**
  `Qwen3.8-27B` rejects Pi's `xhigh`→`max` reasoning mapping
  (template error), so a turn retries until the 900s task
  timeout; the error is recorded in native history and displayed
  when the message ends. Changing effort mapping is Pi/provider
  behavior, not Argus.
- Nothing was pushed. The application is left running on the
  native Compose stack at http://127.0.0.1:8090.
