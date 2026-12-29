# Phase 0 — planning and confirmed failure state

Baseline `88f5f12`. The prior handoff verified only a narrow chat path and explicitly left stale-ref and worker-restart recovery incomplete. The owner reports missing-session, model-switch, selection, new-chat and Git issues. Source and read-only live diagnosis are recorded in the [master plan](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md). Live HTTP evidence confirmed missing history on an existing mapped ref, the reported slash-ID in the model catalog, and distinct outcomes for repo vs workspace-root Git status. Runtime build identity, orphan provenance and underlying Git error remain for implementation to diagnose.

Changed planning files: track master plan, ordered implementation backlog, start instructions, Glimmer handoff prompt, this progress index/note, and roadmap navigation. No runtime code changes, live prompts, model changes, session mutations, redeployments or test execution were performed as part of this planning request. The app replied to health and read-only API calls; that is not chat acceptance.

Validation: links and planned scenarios reviewed against source and the old handoff's specific gaps. Next: R.1, synthetic reproductions and canonical task rejection handling, followed by R.2–R.5. Previous UI parity remains deferred until this track passes.

## Follow-up review of the recovery plan

Plan and backlog revision `1ef08d4` traces the discarded task ID, session-wide stream replay, unconditional idle response, unscoped Stop, first-page link restore, in-memory drafts and loss of model identity across history and task transitions. These findings come from source inspection. Their runtime effects still need reproduction.

The accompanying handoff updates the Glimmer prompt, start page, progress index and repository roadmap pointers. The first implementation step is R.1 with the R.5 rendered fixture. Deploy verified chat as soon as possible, then finish Git and remaining acceptance. Documentation checks cover local links, whitespace and isolated Compose formatting. No runtime change, owner-profile access or live acceptance occurred in this review. All R items remain open.
