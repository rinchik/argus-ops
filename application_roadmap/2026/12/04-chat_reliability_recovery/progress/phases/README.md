# Chat reliability recovery progress

**Recheck fixes deployed** — see
[PHASE_R_RECHECK_FIXES.md](PHASE_R_RECHECK_FIXES.md) for the
confirmed-defect fixes (verifier decisions removed, Stop
binding, attachments, retry identity, bridge indexes, SSH
refresh), full-gate and live-browser evidence, and the
still-untested scenarios. Host endpoint
`http://127.0.0.1:18090`.

The [earlier review](PHASE_R_RECOVERY_REVIEW.md) and [first-save comparison](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) document the baseline. Glimmer reports similar turn-two and turn-three timings after the reload fix. Actual first-paint timing and automatic compaction at the deployed threshold remain open.

- [R.16–R.20 follow-up](PHASE_R16_R20_IMPLEMENTATION.md) reports restored Pi-hole queries, browser approval handling, keyword search, model selection, archive and per-round usage summed into tasks. Preserve those results. Carry forward pending approval cleanup, remaining control coverage and offline semantic search limitations.
- [R.1–R.15 evidence](PHASE_R_IMPLEMENTATION.md) and [original planning record](PHASE_0_IMPLEMENTATION.md) remain available for regression context.

Record each new increment with changed files, commits, commands, browser/build, measured results, unresolved items and the next task. Separate per-request, per-turn and whole-session measurements. Use synthetic fixtures and numeric or redacted evidence only. Keep session data, SSH addresses, identities, configuration, command output and secrets out of the repository.
