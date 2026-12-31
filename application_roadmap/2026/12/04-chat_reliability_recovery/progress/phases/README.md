# Chat reliability recovery progress

**Completed · [R.25–R.27 long chats + R.21–R.24 SSH](PHASE_R25_R27_SSH_IMPLEMENTATION.md)** (`448eb01`–`373ca6d`, not pushed). Steady-state turns measured at 1–2s (was 57–84s), 30-turn recall verified, SSH health/uptime/df proven through chat. App left running at `http://127.0.0.1:8090`. Residuals (cold first-turn prefill, live compaction at threshold, browser pass) are listed in that note.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
