# Cross-VM store qualification (task 04.9)

Disposable synthetic fixture only (`/tmp/argus-049`, removed
afterward). Host Pi 1.11.0 (`/opt/homebrew/bin/pi`) and the
pinned worker image (`argus-worker:qual049`, built from
`--target worker`, Pi 1.10.0) shared one bind-mounted
synthetic agent/session/work tree at the **identical
absolute path** `/tmp/argus-049`. Fake provider
(`fake-local`, `http://127.0.0.1:9`) — no inference ran.

## Method

LF-only RPC harness (`--mode rpc --approve --offline
--agent-dir … --session-dir … --session(-id) … --provider
fake-local --model fake-model-1`), commands `get_state`,
`get_available_models`, `prompt`, `get_state`. Sequential
open → prompt → SIGTERM → reopen in the other runtime.

## Results

| Step                         | Runtime          | messageCount |
| ---------------------------- | ---------------- | ------------ |
| create                       | container 1.10.0 | 0 → 2        |
| reopen by `--session <path>` | host 1.11.0      | 2 → 4        |
| reopen by `--session <path>` | container 1.10.0 | 4 → 6        |

Same session ID and file throughout; appends extend the
same JSONL chain. Identical absolute paths are required
(as in the 00.2a spike).

## Store inventory (synthetic profile)

- Session store: JSONL v3, one file per session under
  `--session-dir`. No SQLite/WAL files are created by a
  bare profile.
- Agent dir after runs: `auth.json`, `models-store.json`
  (written by Pi itself), plus the operator `models.json` /
  `settings.json`. No memory store files exist without an
  extension fixture.
- File locks: Pi writes `trust.json.lock` into the agent
  dir (writable agent root required).

## Unresolved risks (block real mount)

- **Memory store engine/format unproven.** No memory
  extension was loaded; SQLite/WAL cross-VM semantics are
  untested (P4). Real-profile mount stays blocked until a
  synthetic memory fixture proves sequential write/close/
  checkpoint/reopen in both runtimes.
- Version drift: host 1.11.0 vs container pin 1.10.0 —
  re-validate the pin before phase 9.
- Unclean-release denial is enforced by the cooperative
  fence (04.8a unit tests), not by a live crash test here.
