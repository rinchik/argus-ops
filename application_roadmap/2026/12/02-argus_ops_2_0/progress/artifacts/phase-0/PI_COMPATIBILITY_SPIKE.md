# Pi compatibility spike (task 00.2a, early go/no-go)

Disposable synthetic fixtures only. Host CLI used solely against an
explicit throwaway `--agent-dir` / `--session-dir`; the Linux
candidate is the pinned `@earendil-works/pi-coding-agent@1.10.0`
already present in the isolated `argus-ops-test:isolated` image.
No real profile, session, memory, or credential was touched. A fake
provider (`fake-local`, base URL `http://127.0.0.1:9`, unreachable)
was used so no model inference ran; prompts were accepted and
recorded in the session file, model calls failed harmlessly.

## Method

- RPC harness (LF-only framing, no `readline`): spawn
  `pi --mode rpc --approve --offline --agent-dir <dir>
--session-dir <dir> (--session-id | --session) <id> --provider
fake-local --model fake-model-1`, issue `new_session` (create
  only), `get_state`, `get_available_models`, `prompt`, `get_state`,
  `get_commands`, then SIGTERM.
- Synthetic profile: empty `settings.json` + `models.json` with
  only the fake provider. Synthetic workdir with one inert README.

## Proven

1. **Synthetic profile isolation works.** Both host Pi 1.11.0 and
   container Pi 1.10.0 selected `fake-local/fake-model-1` from the
   synthetic `--agent-dir` (40 models in the host catalog list
   includes the fake provider; container list returned the fake
   provider's model).
2. **Host create → container reopen (cross-boundary).** Host created
   session `spike-x` (JSONL v3, cwd recorded). Container Pi 1.10.0
   reopened the **same session ID and file** by `--session <path>`:
   `messageCount` preserved (2 → 4 after a container prompt), and
   the append was visible from the host. Sequential
   open/write/close/reopen across macOS and the Docker Linux VM
   works for native session JSONL.
3. **Container-native create/reopen** also works (Pi 1.10.0,
   session `01a2adc8…`, msgCount 2 → 3 on reopen).
4. **Branch/tree shape:** session files use a `parentId` chain
   (header → model/thinking changes → messages); appends on reopen
   extend the same chain rather than forking.
5. **Read-only diagnostics:** `get_state`, `get_available_models`,
   `get_commands` succeed in both environments (2 built-in commands
   with an empty profile: `llama`, `mcp`).

## Concrete gaps found (must be handled by phases 3–5)

1. **Identical absolute paths are required.** A session created
   under a host cwd (`/private/tmp/…`) could not be reopened in the
   container: Pi prints `Stored session working directory does not
exist` and waits on an interactive prompt, and no non-interactive
   override exists. The spike passed only when the host project was
   bind-mounted at the **same absolute path** in the container.
   Worker design must therefore bind approved projects at identical
   paths (or rewrite stored cwds — not demonstrated).
2. **Trust:** an untrusted project makes Pi exit silently in RPC
   mode. `--approve` (per-run trust) is required; production must
   use explicit trust decisions, never blind auto-trust (plan X2).
3. **Writable agent root:** Pi 1.10.0 writes `trust.json.lock`
   (and `auth.json`/`models-store.json`) into the agent dir; a
   read-only `--agent-dir` fails with EROFS. Scoped writable
   sub-locations are required even when profile content is RO.
4. **`--session-id` creates, `--session <path>` reopens.** Using
   `--session-id` for an existing session started a fresh UUID
   session. The bridge must reopen by file path, not by ID.
5. **Session files are written lazily** — on first prompt, not on
   `new_session`. A bare RPC probe creates no file; do not treat
   "no file yet" as "no session".
6. **Startup network operations** (catalog/package checks) occur
   unless `--offline` / `PI_OFFLINE=1`; the spike used `--offline`.
   Package auto-install from `settings.json` `packages` was not
   exercised and must stay disabled/prebuilt in the worker.

## Not proven (open, blocking parity claims — not UI adoption)

- **Memory store:** engine/format still undetermined (00.2 found
  only 3 memory-named entries, contents unread). No memory fixture
  write/reopen was demonstrated. Phase 4/5 must identify the store
  and prove sequential cross-boundary memory access, or qualify a
  supported single-authoritative memory service.
- **Extension/tool compatibility:** only built-in commands were
  seen. No synthetic extension fixture was loaded; Darwin-only
  dependencies remain unverified.
- **Version drift:** host 1.11.0 vs container 1.10.0 worked for
  session JSONL v3 in this spike, but the pin must be re-validated
  at phase 4 (and the host may update independently).

## Verdict

Session continuity — the UI-adoption gate — is **proven with
conditions** (identical paths, per-run trust, writable lock
locations, reopen by path). Memory and extension parity are
**not** proven and remain phase 4/5 blockers. Do not claim actual
user profile parity from this spike.
