# Start here · Fix the slow second turn in a new chat

**Muse Glimmer · follow-up to `df01c7c`.** Read [AGENTS.md](../../../../../AGENTS.md) and the first section of the [master plan](../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md). Reuse the [previous results](../progress/phases/PHASE_R_FOLLOWUP_IMPLEMENTATION.md). [Copy-ready assignment](GLIMMER_PROMPT.md).

## 1. P0 · Keep Pi on the session it just saved

- [ ] Add a failing regression using the pinned Pi and synthetic local provider from `worker/test/real-pi-compaction.test.ts`. Create a new session and send three short turns. Let Pi write its first file naturally. Count RPC commands and compare synthetic system prompts in memory using a deterministic session-start marker that survives extension reloads. Cover both direct submit and a session command between turns one and two.
- [ ] Fix the stale `activeSessionUnsaved` transition in `worker/src/pi-rpc.ts` for `submitTurn` and `switchToSession`. When the verified active session first acquires its own file, keep it loaded. Reuse existing state and file checks. No extra RPC on every turn, hidden inference, disabled memory or profile edits.
- [ ] For unchanged settings expect zero redundant switches, model or thinking resets, and a stable system prefix. Verify delayed first flush, Stop before persistence, missing files, invalid cwd, real A→B→A selection, restart and branch isolation. Preserve actual memory refreshes, model changes and passive background reads.

## 2. Measure the deployed result

- [ ] In `scripts/recovery-browser-verify.mjs` replace timer-based Enter retries and fallback clicks with one focused submit and task reconciliation. Fail clearly on missing or duplicate acceptance. After Stop, verify the task cancels and a new prompt gets its own rendered answer.
- [ ] Use containerized Playwright 1.52.0 against `ARGUS_BROWSER_BASE=http://127.0.0.1:18090`. Compare a fresh three-turn chat with the same short prompts, model and low thinking before and after the fix. Time send to first visible output and completion. Record task count, provider calls, input and cache reads separately. Compare turn two with warm turn three. Check an inactive tab polling during generation and reload for duplicate history or crossed session state.
- [ ] If turn two still stalls, isolate the next changed component with synthetic comparisons and fix any redundant work. Report cold-start cost separately. Keep API and browser measurements distinct. Never log live prompts, snapshots or private output.

## 3. Close the live compaction gap

- [ ] In a dedicated new chat use bounded synthetic content sized from observed context usage to cross the deployed 32,768-token threshold once. Avoid repeated filler turns. Leave the real budget and shared settings intact. Confirm automatic compaction, native entry, smaller subsequent context, early fact and corrected decision recall, full history after reload and a successful next send. Record duration and usage. Keep manual and reduced-budget results separate.
- [ ] Exercise visible compaction progress, Stop during a slow manual compact and the next reply with a controlled browser fixture. Retain the existing two-cycle Pi test. If a live check cannot finish, record the actual blocker and last measured usage.

## Finish

Run focused Compose tests and `./scripts/verify.sh` for the completed increment. Check the affected rendered flows in Chromium and Firefox and mobile layout. Reuse prior [SSH](SSH_RECOVERY.md) and [long-chat](LONG_CHAT_RECOVERY.md) evidence. Carry forward unverified cases separately, including rendered single-alias SSH output and config refresh from host to worker. Update [progress](../progress/phases/README.md) with build, measurements, coverage and remaining gaps. Commit locally, leave the verified app running on loopback port 18090 and do not push.
