# Chat reliability recovery progress

**Next · P0 [R.25–R.27 long chats](../../backlog/LONG_CHAT_RECOVERY.md), then [R.21–R.24 SSH](../../backlog/SSH_RECOVERY.md).** Both are planned against `b2b2122`. [Read-only observations](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) cover task metrics, the worker's configured compaction threshold, the Mac login and the SSH gateway failure. No SSH, network, profile or chat changes were deployed during planning.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
