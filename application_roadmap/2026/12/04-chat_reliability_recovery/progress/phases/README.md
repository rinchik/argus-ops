# Chat reliability recovery progress

**Follow-up verified · [R follow-up](PHASE_R_FOLLOWUP_IMPLEMENTATION.md) through `7a56706`.** The handoff reports fast warm turns, 30-turn recall below the compaction threshold and successful read-only SSH through the API. [Independent worker observations](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) reproduced switching on state reads and duplicate approval requests. Passive state reads, SSH single-grant execution, compaction TTL/cancel delivery and rendered Chromium/Firefox/mobile acceptance are verified; remaining gaps (new-session turn-2 re-prefill component, live deployed compaction at the real budget) are recorded in the follow-up note.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
