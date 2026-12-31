# Chat reliability recovery progress

**Open · [one consolidated R.1–R.27 assignment](../../backlog/START_HERE.md).** The [independent review](PHASE_R_RECOVERY_REVIEW.md) records the 616-test baseline, deployed read-only browser checks, isolated failures and unverified workflows. Continue in one implementation note with per-scenario evidence. [Previous implementation handoff](PHASE_R_FOLLOWUP_IMPLEMENTATION.md) through `df01c7c`. The host endpoint is `http://127.0.0.1:18090`.

A [controlled Pi comparison](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) reproduced a redundant same-session reload on turn two after the first file appeared. Reconciling saved state once kept the synthetic system prompt stable. Production timing impact and automatic compaction at 32,768 tokens remain unverified.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
