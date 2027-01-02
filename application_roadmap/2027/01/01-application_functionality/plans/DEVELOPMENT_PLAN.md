# Argus Ops · Application development plan

Use the [audit](../progress/phases/PHASE_A_IMPLEMENTATION.md) for the baseline and the [ordered backlog](../backlog/START_HERE.md) for execution. This track coordinates application-wide fixes. The December [recovery checklist](../../../../2026/12/04-chat_reliability_recovery/backlog/START_HERE.md) retains the detailed R.1–R.27 cases. Keep the existing Pi Web interface, native Pi profile and durable Argus task/event/audit pipeline.

## Release sequence

**Current owner priority.** Complete the [D3 and D6 pass](../backlog/ARGUS_PROMPT.md) before D4. Diagnose false missing-session warnings, preserve recoverable history and give Sessions the full available sidebar height with Explorer collapsed on startup. Verify the Codex-style layout on desktop and phone. Resume R.25–R.27 next.

1. **Local deployment and operator intent · D0–D1.** Resolve the changed network contract. Ensure an approval belongs to the visible work and a terminal resize cannot submit input. These affect which actions the operator authorizes. They take precedence over feature work.
2. **Dependable conversations · D2–D3.** Establish trustworthy per-task browser assertions before measuring performance. Repair completion, recovery of unsent work and incomplete exports. Preserve the existing terminal event order, session identity, real retry stages and native history.
3. **Sustained chat and infrastructure · D4–D5.** Finish R.25–R.27 before R.21–R.24. Reuse the [previous optimization and SSH work](../../../../2026/12/04-chat_reliability_recovery/progress/phases/PHASE_R25_R27_SSH_IMPLEMENTATION.md). Compare the same local model, effort, tools, memory and synthetic input through direct Pi and Argus. Preserve working skill discovery and isolate time spent obtaining results from time spent generating the answer.
4. **Remaining product and release · D6–D8.** Finish the exposed control inventory, reporting, recovery and release verification. Keep CLI-managed changes explicit. Do not add a second profile, online dependency, browser login, or mandatory readiness check.

## How to decide what to change

- Use each finding's smallest reproducer. Record the original behavior, actual effect and fixture before changing runtime code. A missing browser assertion warrants a better test. A failed selector alone does not justify redesigning the app.
- For each supported control record view, action, backing effect, visible result, reload or reopen, failure recovery and test environment. Mark unavailable capabilities with their concrete reason. Check both normal and empty states. Reuse passing evidence for unchanged behavior.
- Record timing from the matching task's event and browser paint. Compare model time, transport, history work and UI separately. For latency, establish the warmed reference before tuning, publish measured before/after values and explain sustained regressions. Do not suppress tools, memory or thinking to improve the measurements.
- Keep real sessions read-only during inspection. Use synthetic fixtures for state-changing, failure, replay and concurrency tests. Live acceptance uses dedicated fresh conversations under existing browser ownership and approved diagnostics only. Record counts and sanitized outcomes without content or identifiers.
- D0 blocks deployed checks only if the local endpoint remains unavailable. D1–D7 can proceed in isolated Compose. D2 supplies reliable measurements for D4. Optional services cannot block ordinary chat. Reassess the running build after concurrent changes and preserve unrelated work.

## Completion record

Update the phase note per verified slice with commit, changed paths, test command, browser/build, outcome, migration impact, outstanding risk and next case. Mark each row passed, failed, partial, blocked or intentionally unavailable. Use one focused check per fix and the full gate for a completed runtime increment. Keep previous results attached to their actual revision. No migration is required for the planning change. Evaluate backward compatibility before changing durable task, approval or session data.
