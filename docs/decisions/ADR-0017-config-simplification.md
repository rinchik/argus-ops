# ADR-0017: Configuration simplification for a single-machine deployment

- Status: accepted
- Date: 2026-12-21

## Context

Argus Ops runs only on the operator's Mac mini, in a container, against a
host Ollama. The original `ARGUS_*` surface (~35 variables) included many
values that are determined by the container layout itself (`/var/lib/argus/*`
paths, the `pi` executable, the `0.0.0.0:8090` in-container bind), by
Pi's own config (`models.json` baseUrl), or by single-process
architecture (concurrency, TTLs, timeouts). Operators had to re-state
values they could not meaningfully change.

## Decision

Keep environment variables only for operator-specific values:

- Discord token + guild/channel/user allowlists, command prefix, progress.
- Pi provider/model/thinking choice and the `--tools` allowlist
  (security policy).
- Explicit Pi resource locations (only when mounting host resources
  read-only).
- Optional `ARGUS_API_TOKEN` and `ARGUS_LOG_LEVEL`.

Everything else became a named constant or is derived at runtime in
`src/config/index.ts`:

- Paths: `DATA_ROOT` (`/var/lib/argus`) → workdir, agent dir, DB path.
- API bind `0.0.0.0:8090` (host exposure stays loopback via Compose);
  Host allowlist is loopback-only.
- Concurrency `1`, session idle TTL 30 min, Pi timeouts 15 min / 10 s.
- Pi executable is always `pi`; the appended instructions file is
  `<agentDir>/agent-instructions.md` when present; the Ollama probe URL
  is derived from `models.json`.
- Logging is stdout-only; secret redaction is always on (no opt-out).

`loadConfig` takes test-only in-process overrides for paths (never env
vars). Setting a removed variable is silently ignored — the code, not
the environment, owns those values.

## Consequences

- `.env.example` shrinks to the Discord/model/token/log-level surface.
- Less startup surface to misconfigure; fail-closed validation still
  applies to what remains.
- Changing a fixed value (e.g. the DB path) now requires a code change
  and a rebuild — acceptable for a single-machine, container-only app.
- The Dockerfiles bake in only `ARGUS_PI_PROVIDER`/`ARGUS_PI_MODEL`.
