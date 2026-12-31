# Phase R follow-up implementation

Follow-up to `4737da2` per `backlog/START_HERE.md` / `GLIMMER_PROMPT.md`.
Commits: `4ce85e5` (passive reads), `a764c6b` (SSH single grant),
`dfd8d47` (host port 18090 on this machine), `7a56706` (compaction TTL +
cancel delivery), `aae7277` + `90b4113` (formatting only).
All local; nothing pushed. App left running on `127.0.0.1:18090`.

## 1. Passive state reads (R.25)

- Inactive `get_state` / `get_session_stats` are answered from the session
  file only (`worker/src/session-snapshot.ts`): last model/thinking level,
  entry/message/compaction counts, no live fields (`isCompacting`,
  `contextUsage` stay absent, not invented). `sessionCommand` no longer
  switches for inactive reads; `abort_compaction` only acts on the active
  session.
- `fetchAgentState` treats a missing `contextUsage` key as unknown.
- Tests: `session-snapshot.test.ts`, `passive-state.test.ts` — zero
  `switch_session` across A→B→A, unknown ids reject
  `requested session not found`, `pi-process.test.ts` still passes.

## 2. SSH one decision, one effect (R.21)

- The pre-tool gate spends the one-use grant; the SSH handler now reuses a
  recorded, digest-checked grant keyed `runId:toolCallId` exactly once with
  `preApproved` instead of re-evaluating (which re-requested approval).
- `classify.ts` hardened: `journalctl -o/--output/--file/--directory/--root`,
  mutating `ip` subcommands, `/etc/shadow` and `/proc/*/environ` operands.
- Real-Pi fake-model test `real-pi-ssh-single-grant.test.ts`: exactly one
  `run.approval_requested` and one runner execution for alias `dell`;
  negative control (stashed `pi-rpc.ts`) failed as expected. Config refresh
  tests prove targets reload per probe and a singular alias contacts only
  that exact target.

## 3. Compaction (R.26)

- `dispatchAndAwait` enqueues with
  `ttlMs: max(commandTtlMs, timeoutMs + 30_000)` so a 300 s manual compact
  outlives the 60 s default bridge TTL.
- Relay dispatches `session_command` `compact` in the background
  (`inFlight`) so `abort_compaction` is claimed concurrently instead of
  queueing behind summary generation. Relay runtime test proves it.
- Real-Pi isolated-fixture test `real-pi-compaction.test.ts` (pinned Pi
  1.12.0, synthetic model, 8192-token window, 512-token threshold,
  `keepRecentTokens: 200`, test-only settings in the synthetic agent dir):
  two automatic compactions with native compaction entries, a summary in the
  next provider request, recall of `SYNTH-FACT-42` after the second, and
  Stop during a slow manual compact followed by a successful next send.
  Stable across 3 runs. Shared profile `settings.json` untouched.

## 4. Latency (measured live, API only — not browser evidence)

Fresh session, default model `muse-glimmer-1.5:30b-nvfp4`, low thinking:

| Turn                     | Elapsed | Input | Cache read    |
| ------------------------ | ------- | ----- | ------------- |
| New session 1            | 98.4 s  | 9,152 | 288           |
| New session 2            | 52.2 s  | 6,091 | 3,377         |
| New session 3            | 2.0 s   | 13    | 9,483         |
| Existing session (after) | 2.0 s   | 13    | 9,511 / 9,539 |

Cold first-turn prefill (~9.4 k tokens) is unavoidable model cost. The
turn-2 re-prefill (~2.7 k tokens) is a one-time new-session first-prompt
artifact: existing sessions are warm immediately, and turns 3+ are warm, so
it is not Argus polling (polling no longer switches Pi, section 1). The
exact prefix component is not observable from Argus (Ollama does not expose
prompt bytes); recorded as an open item, not claimed fixed. Post-memory-write
snapshot refresh remains a one-time ~95 s cost by the owner's memory
extension design (snapshot refresh on long-term write); memory is preserved
and no warm-up inference is used.

## 5. Rendered browser acceptance (containerized Playwright 1.52.0)

- `scripts/recovery-browser-verify.mjs` — **RECOVERY-VERIFY PASS**:
  Chromium desktop + mobile and Firefox: crashing-session history,
  bare-URL restore, exact replies, thinking expansion, Stop during long
  generation settles and the composer accepts the next turn, no page errors.
- `scripts/browser-verify.mjs` (`ARGUS_BROWSER_CHAT=1`) — **BROWSER-VERIFY
  PASS**: shell, catalog, inventory, file roots, two distinct turns,
  native history + `model_change` persistence, reload, mobile composer.
- Both run via `docker run --network host` against the deployed build on
  `127.0.0.1:18090` with `playwright-core@1.52.0`.

## Validation

Full `./scripts/verify.sh` exit 0: control 330, web 85, worker 165,
relay 20, egress 16 tests; lint/typecheck/build/web/runner checks pass.

## Open items / residual risks

- New-session second-turn re-prefill (~2.7 k tokens, ~52 s) — component
  not observable from Argus; warm from turn 3 and immediately for existing
  sessions. Revisit if Ollama prompt inspection becomes available.
- Deployed compaction at the real 32,768 budget was not exercised live
  (would need many filler turns on the 30 B model); automatic compaction is
  proven with pinned Pi at a reduced test-only budget. A controlled
  deployed compaction check remains a follow-up.
- SSH read-only classification is heuristic by design; unknown forms fall
  through to approval. Denial/expiry/Stop/epoch-loss paths are covered by
  unit tests, not a live deployed fault injection.
