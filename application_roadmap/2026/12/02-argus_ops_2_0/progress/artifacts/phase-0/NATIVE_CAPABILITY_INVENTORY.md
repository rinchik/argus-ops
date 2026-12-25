# Native Pi capability inventory (task 00.2, read-only)

Collected without starting Pi, extensions, or any session. Only
metadata was inspected: binary path/version, `pi --help` flags,
profile entry categories, file counts, and JSON top-level key names.
No auth values, settings values, session, memory, or prompt contents
were read or recorded. Private operator-only detail (exact profile
paths beyond the default location) stays outside the repository.

## Host / runtime facts

- Host: macOS (Darwin) arm64; Docker Desktop Linux VM: `linux/aarch64`.
- Host UID/GID: 501/20 (container runs as non-root uid 10001 in
  production; worker UID mapping is a phase-4/9 decision).
- Host Pi: `/opt/homebrew/bin/pi` (Homebrew symlink), version
  **1.11.0**. Container image pins
  `@earendil-works/pi-coding-agent@1.10.0` (Dockerfile, dev + runtime
  targets).
  - **Version drift (gap):** host CLI and container Pi differ by one
    minor release. 00.2a must prove session-format compatibility
    between 1.11.0 (host) and the pinned Linux candidate before any
    shared-profile claim; the pin must then be re-validated.
- No `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR` overrides
  are set in this shell; the default profile location
  (`~/.pi/agent`) is in use.
- `pi --help` confirms: `--agent-dir`, `--session-dir`,
  `--session`, `--session-id`, `--fork`, `--no-session`,
  `--provider`/`--model`, `--tools`, `--no-builtin-tools`,
  `--mode rpc`, `install`/`remove`/`list`/`config`/`auth`/`mcp`
  subcommands. Session storage and agent dir are overridable —
  the basis for scoped mounts in phases 4/9.

## Profile layout (default location, categories only)

- Present: `settings.json`, `models.json`, `auth.json` (presence
  only; values never read), `AGENTS.md`, `sessions/`, `skills/`,
  `extensions/`.
- Absent: `prompts/`, `themes/`, `keybindings.json`, `SYSTEM.md`.
- `sessions/`: 154 files, all `.jsonl`, in 18 subdirectories
  (depth ≤ 2 — consistent with per-cwd session grouping). Session
  IDs, cwds, and contents not recorded.
- `skills/`: 1 top-level directory, 18 nested entries (files/dirs
  counted only; skill names not recorded).
- `extensions/`: 1 top-level entry (a file; contents not read).
- Memory-named entries under the profile (depth ≤ 3): 3. Their
  location/type is recorded in a private operator-only manifest;
  contents were not read. The memory store engine/format is
  **unverified** — a blocking question for 00.2a/phase 5.
- Top-level profile entries: 18.

## Configuration (key names only)

- `settings.json` keys: `compaction`, `defaultModel`,
  `defaultProvider`, `defaultThinkingLevel`,
  `enableInstallTelemetry`, `extensionChangelogVersions`,
  `hideThinkingBlock`, `lastChangelogVersion`, `packages`, `retry`,
  `theme`. Values not recorded. `packages` presence means Pi may
  auto-install configured packages at startup — phase 4 must
  disable/prebuild that path (plan X2).
- `models.json`: single `providers` object containing only
  **`ollama`** — no cloud provider is configured in the local
  models file. This supports the local-only constraint today, but
  `auth.json` contents and extension model calls were not
  inspected; the worker must still enforce an allowlist (phases
  3–4), never trust this inventory alone.

## Project cwd mapping

- Host project cwd is an absolute macOS path; the container maps
  project paths under `/var/lib/argus/workspace` (production) and a
  staging bind at `/app` (isolated test/dev). No verified
  host↔container cwd mapping exists for session continuity yet —
  00.2a must demonstrate the same native session ID/cwd handling
  across the boundary with synthetic fixtures.

## Readiness / gaps

| Area                    | Status        | Note                                                                 |
| ----------------------- | ------------- | -------------------------------------------------------------------- |
| Pi binary + version     | Partial       | Host 1.11.0 vs container pin 1.10.0 — drift unverified               |
| Agent/session overrides | Ready         | `--agent-dir`, `--session-dir` confirmed in help                     |
| Local-only providers    | Ready (today) | `models.json` lists only `ollama`                                    |
| Session store           | Partial       | JSONL, 154 files / 18 cwd groups; cross-platform safety unverified   |
| Skills / extensions     | Unverified    | Counts only; Darwin-only dependencies and startup behavior unchecked |
| Memory store            | Unverified    | 3 memory-named entries; engine/format unknown — 00.2a blocker item   |
| Package auto-install    | Risk          | `packages` in settings; must be disabled/prebuilt in worker          |
| Cwd mapping             | Unverified    | No host↔Linux mapping proven                                         |

No capability above is claimed as shared-profile parity. 00.2a and
phases 4–5/9 must prove each item with synthetic fixtures before
adoption.
