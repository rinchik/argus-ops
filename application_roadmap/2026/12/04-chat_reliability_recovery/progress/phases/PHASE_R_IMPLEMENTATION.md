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
