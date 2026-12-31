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

(append per increment: files, commit, commands, measured results, next task)
