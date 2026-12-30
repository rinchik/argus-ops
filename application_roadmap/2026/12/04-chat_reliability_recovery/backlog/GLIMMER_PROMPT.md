# Local Muse Glimmer · Finish operational recovery

Read `AGENTS.md` and the **Remaining work** section of `application_roadmap/2026/12/04-chat_reliability_recovery/backlog/OPERATIONAL_RECOVERY.md`. Execute that checklist. Reuse the verified work at `90b2d19`.

Start with Pi-hole. The Mac gets HTTP 401 without credentials. Gateway TCP times out. A stale Argus pilot network overlaps the destination. Test that hypothesis with a scoped before/after comparison under the existing authorization rules. Preserve production and unrelated networks. Keep access through the gateway. Verify one browser request returns the actual ten latest blocked events, or the true smaller count.

Finish token accounting, deterministic failure handling, approval behavior and remaining regression coverage. Measure actual provider calls and usage. Keep working through independent items if one is blocked. Report only verified outcomes and exact remaining gaps. Leave the app running, commit locally and do not push.
