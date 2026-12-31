# R.25–R.27 long chats + R.21–R.24 SSH — Implementation Notes

Baseline: `b2b2122` (owner priority override in
`348b40f`). Commits (not pushed): `448eb01`, `015c12d`,
`a1a1e73`, `5a93ec2`, `bdbe257`, `32c0411`, `373ca6d`.
App left running at `http://127.0.0.1:8090` (browser
ownership, epoch 13). Live `docker/native.env` SSH
overlap fixed on disk (git-ignored, not committed).

## Measured baseline (before)

Five short turns, one native session, `low` thinking:

| Turn | Elapsed | Input  | Cache read |
| ---- | ------- | ------ | ---------- |
| 1    | 83.9s   | 10,383 | 9,405      |
| 2    | 79.9s   | 10,248 | 288        |
| 3    | 57.6s   | 7,201  | 3,361      |
| 4    | 56.6s   | 7,227  | 3,361      |
| 5    | 57.7s   | 7,252  | 3,361      |

Direct Ollama probe: 9k-token prefill ≈ 69s; prompt cache
hits (cached_tokens 9,152) only when the prefix is
byte-stable. `submitTurn` re-sent `switch_session`,
`set_model` and `set_thinking_level` every turn, rebuilding
the provider prefix and collapsing cache reuse.

## What changed

- **Prefix stability (R.25).** `worker/src/pi-rpc.ts`
  probes `get_state` first and skips `switch_session`,
  `set_model` and `set_thinking_level` when already
  effective; `sessionCommand` skips switching away from
  the active session. New fake-Pi dedup regression test.
- **Working budget (R.26).** `prepareRuntimeAgentDir`
  applies a runtime-copy-only per-model compaction
  override (32,768-token working threshold, 8,000
  keep-recent) derived from each catalog window. The
  shared profile `settings.json` and its `enabled` flag
  are untouched. Manual `compact` waits 300s (RPC and
  bridge) instead of 10s/15s.
- **Live state (R.27).** `fetchAgentState` reads real
  `isCompacting`/`autoCompactionEnabled`/`contextUsage`
  from the worker via `get_state` + `get_session_stats`
  instead of hardcoding values and re-fetching history on
  every poll.
- **Gateway (R.21).** SSH targets removed from
  `ARGUS_EGRESS_CONNECT_HOSTS` (live env, example, check
  script, docs). An authority in both lists is rejected
  immediately with 409 instead of hanging in the
  HTTP-inspected branch.
- **Host-key lookup (R.22).** Rendered SSH config sets
  `HostKeyAlias <alias>`; the scoped `known_hosts` is
  keyed by alias, not address.
- **Commands (R.23).** Health defaults to `uptime` (no
  synthetic fixture file); `log-tail` without a configured
  file explains itself. `command` probes support arbitrary
  read-only diagnostics directly (`df -h`, `systemctl
status`, `journalctl`, …); mutating/privilege/opaque
  commands wait for a one-use exact-action grant. Failures
  map to sanitized categories (`host_key_mismatch`,
  `auth_failed`, `remote_missing`, `remote_nonzero`,
  `gateway_failure`, `timeout`, `cancelled`, …). Added a
  `list` probe for alias discovery; exact alias names
  resolve directly.

## Measured after (deployed app, same pattern)

Five turns: 88.0s, 80.9s, **2.0s, 2.0s, 2.0s** (cacheRead
10.8k, new input 14 tokens/turn). 30 turns: turns 3–30
1–2s except a one-time 16s memory-snapshot refresh and a
95s post-write prefix rebuild; turn-30 recall answered
**codename ZEPHYR-42, backup window 04:15 UTC** (turn-15
correction applied). Max request totalTokens 13,113 —
below the 32k compaction threshold, so no compaction
fired (correct for short turns; threshold is a ceiling).

SSH through chat (API the browser uses): “Check the Dell
server” returned real hostname/uptime for both Dell
aliases; “Run uptime on Dell” returned live uptime;
“Run df -h on Dell” returned live disk output — zero
approvals for read-only commands.

## Validation

- `./scripts/verify.sh`: exit 0 — 330 control-plane,
  85 web, 156 worker, 19 egress, 16 relay tests; lint
  warnings only.
- `scripts/check-native-config.sh` updated (not re-run
  against the live tree; synthetic render only).
- Browser UI exercised through the same HTTP endpoints
  as the deployed browser; no Chromium available on the
  host for a live browser pass (see residual risks).

## Residual risks / follow-ups

- First turn of a fresh session still pays a cold ~10.5k
  token prefill (~60–90s on the 30B local model). Sustained
  latency after warm-up is 1–2s; a memory write invalidates
  the cached prefix once (~60–95s) until the snapshot
  stabilizes. Both are provider prefill costs, not
  duplicate work.
- Compaction itself (summary generation + two compaction
  cycles at the 32k threshold) is covered by unit tests
  and the budget override, but not yet proven live at
  scale — the 30-turn fixture stayed below the threshold.
- Chromium/Firefox/mobile browser pass for the new
  `fetchAgentState` path and SSH results after reload was
  not run (no browser tooling on the host); API-level
  equivalents were verified.
- QMD semantic search and other R.16–R.20 residuals
  unchanged.
