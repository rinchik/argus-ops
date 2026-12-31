# Chat reliability recovery progress

**Partially verified · [long chats and SSH](PHASE_R25_R27_SSH_IMPLEMENTATION.md) through `4737da2`.** The handoff reports fast warm turns, 30-turn recall below the compaction threshold and successful read-only SSH through the API. [Independent worker observations](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) reproduced switching on state reads and duplicate approval requests. Use the [remaining checklist](../../backlog/START_HERE.md) for implementation, real compaction and rendered acceptance. The review changed documentation only.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
