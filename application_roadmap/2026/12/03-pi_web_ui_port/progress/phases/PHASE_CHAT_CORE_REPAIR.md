# Chat Core Repair — implementation evidence

Baseline defects were confirmed in code and live state, then fixed in
small commits. Chat is verified end-to-end in the deployed browser
and in the real Pi profile.

## Fixes (commits)

- `fc507d8` — Worker native-session lifecycle. `worker/src/pi-rpc.ts`
  tracks the verified active session via `get_state`
  (`activeSessionId` / `activeSessionUnsaved`). A file-less ID is
  accepted only for that exact active unsaved session; unknown IDs
  reject with `requested session not found` instead of acting on the
  loaded session. `switchToSession` no longer silently no-ops.
- `08635f4` — Rejection propagation. Migration 14
  (`bridge_commands.error`), redacted/capped reasons in
  `src/bridge/listener.ts` / `src/db/store.ts`, relay forwarding,
  fail-fast polling in `NativeEngine.waitForSettled`, and history
  error distinction (missing file 404, timeout 504, other 502).
- `e593234` — Stream transitions. `native-stream.ts` moves to a
  newer submit run after `run.done`/`run.error`, emits SSE `id:`
  fields, resumes from `Last-Event-ID`; the client resets partial
  accumulation on `gap` frames.
- `50b7f45` — Full history. Worker `before` paging stays within the
  selected leaf branch; `fetchFullSessionHistory` pages backwards
  in 200-entry pages; `Full history` downloads the complete history
  as `argus-history-<id>.json` with a visible error banner;
  `file://`/drive-path links render as inert text.
- `736a713` — Identity. Empty-chat banner and sidebar title read
  Argus Ops; translation strings rebranded; dead PWA registration
  and unreferenced donor icon PNGs removed. Provenance comments
  and MIT attribution retained.
- `c1624f5`, `e0266c7` — Verification tooling: native-smoke
  new-session two-turn flow with profile persistence assertions;
  browser-verify rendered-composer chat test (settle wait,
  reload, CSP-safe locators).

## Live verification (http://localhost:8090, real profile)

- New session created via API in `/Volumes/Projects/workspace/argus-ops`;
  first and second prompts both completed with exact marker replies;
  history returned 7 entries (model/thinking changes, system,
  user/assistant ×2).
- Real profile file for that session: correct `cwd`, user and
  assistant entries for both turns, `stopReason: stop`.
- Rendered browser (Playwright, desktop 1440×900): 7/7 PASS —
  no Pi Web branding, Argus Ops present, first prompt reply
  rendered, second prompt reply rendered, history persists after
  reload, no failed history requests, no console/page errors.
  The browser session's native file contains both turns with
  `stopReason: stop`.
- `./scripts/native-smoke.sh` (synthetic profile, fake model):
  PASS, including the new-session two-turn persistence checks.
  The live app was stopped only for the port-8090 smoke run and
  restarted afterwards; health OK.

## Residual / next

- Stale-ref UI (offer a new draft retaining unsent text) and
  worker-restart draft recovery are fail-fast today (immediate
  error, no stall) but the draft-offer UX is not built.
- Full history is a paginated JSON download; native `export_html`
  staging is not implemented.
- Browser-verify chat covers new session + reload; switching to
  a pre-existing CLI session in the browser and attachments are
  covered by native-smoke/API checks, not the browser script.
- Continue with `PROFILE_PARITY_AND_FUNCTIONAL_COMPLETION.md`
  C.1–C.4, then secondary parity. Nothing pushed.
