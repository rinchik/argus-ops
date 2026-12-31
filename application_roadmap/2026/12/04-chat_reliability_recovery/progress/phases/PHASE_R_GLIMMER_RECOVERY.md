# Phase R Glimmer recovery — consolidated R.1–R.27

Status: **in progress**. Started from review checkout `cb2856d` (review `d15d0a1`).
Deployed app was healthy at `http://127.0.0.1:18090` (Pi 1.12.0) before work.
Identity: `muse-glimmer-1.5:30b-nvfp4`, ollama, xhigh, PI harness.

## Confirmed defects to fix (independent review)

1. Previous-answer replay: `src/api/routes/native-stream.ts` (any active task
   enables latest session run) + `web/src/pi-web/lib/agent-event-connection.ts`
   (missing old task ID accepts new pin without reconnect). Existing transition
   test expects earlier run without matching task ID.
2. Rejected sends lose draft: `lib/agent-client.ts` wraps API errors as 503;
   `hooks/useAgentSession.ts` only narrow rejection code, no stable retry key;
   `src/ingest/native-dispatch.ts` compares only session+prompt for key reuse.
3. First-save / passive reads: inactive `get_commands` switches session
   (`worker/src/pi-rpc.ts`); unchanged inactive-file reparsing (`session-snapshot.ts`);
   `src/db/store.ts` repeatedly materializes bridge command table.
4. Sibling answers + missing images + truncation: `worker/src/session-history.ts`
   default returns both siblings; `entryToMessage` flattens single image to empty
   text; `projectContent` stops slicing after budget exhausted (20k+25k blocks
   both survive 20k limit).
5. Stale approvals: `src/db/store.ts` pending count includes expired; decision
   approves expired; `approvals.ts` + `usePendingApprovals.ts` banner filtering
   only local. 24/28 pending expired in read-only aggregate.
6. Compaction overrides: `worker/src/runtime.ts` spreads generated overrides
   last, replacing explicit 45000/12000 with 32768/8000 (disabled stays disabled).

## Plan

- Fix 1–6 with permanent regression tests at failing boundary, small commits.
- Then: Stop/steer/queue, first-save reconcile, passive inspection caching,
  branches/history, thinking/tools, compaction (synthetic + real threshold),
  approvals expiry at source, SSH R.21–R.24, skills/memory R.16–R.20,
  model/composer, full control inventory, browser scripts (Chromium+Firefox,
  desktop+mobile), full `./scripts/verify.sh`, redeploy, live browser checks
  with real profile, measured timings.
- Leave app running at 127.0.0.1:18090, commit locally, do not push.

## Evidence log

- `f727e87` progress note created.
- `55d5418` stream replay (active-task binding, exact-pin client),
  stale approvals (store expiry, pending-only endpoint, 410,
  migration 17 CHECK rebuild), compaction explicit overrides win,
  json_extract run lookups. Focused 31 passed.
- `f07339f` definite rejections preserve status/code; one
  idempotency key per send; dispatch fingerprint includes
  model/provider/thinking/attachments. Web 88 passed.
- `90995b4` history default ancestry + treeEntries, text/media
  bounds, single-image survival. Worker 8, web 89 passed.
- `2165c3f` first-save reconcile, passive get_commands (cwd
  cache), snapshot mtime cache. Worker 23 passed.
- `69174ff` SSH refresh script from host `ssh -G` (synthetic
  test passes; dry-run resolves all 3 aliases).
- `4a29806` Stop targets running task; real queued-task display.
- `3f39bed` compaction drop-vs-control assertions.
- Full `./scripts/verify.sh` exit 0 (333 control, 89 web, 170
  worker incl. real-pi-compaction 3, 20 relay, 16 egress).
- `95d60e7` Stop during submit-ack window recorded as
  abort intent (live repro: no cancel before fix).
- Live verification (scripts/recovery-live-verify.mjs,
  scripts/memory-live-check.mjs): Chromium, Firefox and
  mobile all pass. Measured same-model turns: cold
  first-output 57-115s, warm turns 2.8-3.1s first /
  22-35s total; turn 2 ~= turn 3. whoami, Dell uptime,
  Pi-hole blocked queries, HTTP-400 draft restore, Stop
  and reload persistence all pass; memory_search finds
  ZEPHYR-42. SSH targets refreshed live (3 aliases).
- Full `./scripts/verify.sh` exit 0 at `1603fc1`
  (333 control, 89 web, 170 worker, 20 relay, 16 egress).
- App deployed and healthy at http://127.0.0.1:18090.
  Residual: cold first turn is model-bound (~1-2 min);
  Pi-hole prompt occasionally requests approval for
  opaque shell — gate working as designed; semantic
  memory embeddings remain offline/qmd-owned.
