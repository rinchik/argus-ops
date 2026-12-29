# Phase 7 — Profile parity continuation (from b0b5dd8)

## Implemented and verified live (2026-12-29)

- **P.1a/b/c core**: `worker/src/profile-models.ts` is the authoritative
  catalog from the real `models.json`/`settings.json`, filtered by local
  endpoints (loopback/gateway equivalence), secrets stripped. Live
  `/v1/native-resources/models` returns all 10 Ollama models with real
  metadata, `defaultProvider=ollama`, `defaultModel=muse-glimmer-1.5:30b-nvfp4`,
  `defaultThinkingLevel=xhigh`, and all 6 configured packages. Browser
  verify (Playwright, containerized) passes 10/10 checks including no
  console errors.
- **P.2a core**: inventory projects all `settings.json` packages with
  installed/unknown status (npm `node_modules`, git `<host>/<owner>/<repo>`).
- **P.3a**: file roots return canonical display paths; web `matchRoot`
  resolves absolute cwds. Found and fixed Fastify `maxParamLength: 100`
  rejecting 101-char HMAC handles (explorer root now lists).
- **P.4c**: native-first rename via Pi `set_session_name`; title generation
  through the worker with a first-use durable title-model picker
  (migration 13). Not yet exercised live end-to-end (needs a model call).
- **P.4b partial**: `navigate_tree` actually moves Pi's leaf;
  `abort_compaction` surfaces failures.
- **P.4e partial**: history projects toolResult/model/thinking/usage/
  compaction metadata.
- **P.4f partial**: `run.thinking` is transient in-memory only, never
  journaled; oversized payloads journaled as metadata only.
- **P.5a partial**: real app/Pi versions in `/v1/health` + UI, Ops links
  to all seven operations pages, donor OAuth EventSource removed.
- **Crash respawn fix**: `pi.onExit -> supervisor.markCrashed()` was
  never wired; a dead Pi child now restarts via the ownership watch loop.
- **Live turn**: after reconciling a redeploy-induced uncertain fence
  (services stopped, no Pi child, released journal + DB row), a real
  task completed with the exact reply `live-verify-ok` and persisted
  in a new native session file under the real profile.

## Validation

- `./scripts/verify.sh` passed (full gate) at c0ba425; the only
  subsequent runtime change (one-line crash wiring + param length) was
  deployed and live-verified. Re-run the gate before handoff.
- `scripts/browser-verify.mjs` (Playwright in-container, `--network host`)
  passes against the live app.

## Remaining (not complete)

P.2b (real agent profiles/tools/system prompt), P.2c (settings/package
editing), P.3c (terminal key handling, Git worktrees), P.3d (binary
upload/download), P.4a (per-run stream binding), P.4d (memory full-record
edit), P.4e (full export, delete), P.4f (stream transition to later runs),
P.5b (mobile/interactive browser suite, native-smoke port parameter).
Do not treat panel presence or HTTP 200 as completion for these.
