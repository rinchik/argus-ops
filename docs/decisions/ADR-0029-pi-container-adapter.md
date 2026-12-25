# ADR-0029: Container Pi adapter

- **Status:** Accepted (task 04.1)
- **Date:** 2026-12-25

## Context

The worker needs a real Pi RPC client inside the container,
distinct from the 1.x host `PiClient` (`--no-session`,
`--no-approve`). Shared-profile mode must persist sessions,
use reviewed resource trust, and use the pinned Linux Pi
(`@earendil-works/pi-coding-agent@1.10.0`) that matches the
compatibility spike (container 1.10.0 reopened host-created
sessions).

## Decision

- `worker/src/pi-rpc.ts` (`PiRpcProcess`) spawns Pi with
  structured argv only:
  `--mode rpc --approve --offline --agent-dir <dir>
--session-dir <dir>`. No `--no-session` in shared mode.
- Minimal environment: `PATH`, synthetic `HOME`,
  `PI_CODING_AGENT_DIR`, `LANG`. No host secrets, no shell.
- LF-only framing via the shared `JsonlFramer` (moved to
  `shared/runner-protocol/src/framing.ts`, re-exported from
  `src/pi/framing.ts`), bounded 64 KiB stderr tail, readiness
  on the first successful `get_state` response, and
  SIGTERM-then-SIGKILL shutdown.
- `start()` emits `run.started`; Pi `message_update` deltas
  map to `run.delta`, `agent_settled` to `run.done`, with
  strictly increasing per-run cursors.

## Evidence

`worker/test/pi-process.test.ts` against a synthetic
`fake-pi.mjs` fixture: U+2028 survives framing, records
split across writes reassemble, cursors are 1/2/3, abort
settles. Existing `test/pi-client.test.ts` and framing tests
still pass (unchanged behavior).

## Risks / follow-ups

- Host Pi 1.11.0 vs container pin 1.10.0 drift: re-validate
  before owner-profile use (phase 9).
- The adapter trusts `--approve` (resource trust review is
  an operator decision per profile manifest); no auto-install.
- Real Pi startup in Docker is proven only at image build
  time; a live smoke run needs the fixture mount (03.7).
