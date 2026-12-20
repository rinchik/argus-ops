# ADR-0013: Eager, fail-closed configuration validation with zod

- Status: accepted
- Date: 2026-12-20

## Context

A misconfigured deployment must not run in a degraded or insecure state (for
example an empty Discord allowlist that could later be misread as "allow
all", or an empty tool allowlist that silently disables the agent).

## Decision

- All configuration arrives as `ARGUS_*` environment variables and is
  validated once at startup by a zod schema (`src/config/index.ts`).
- Any violation throws a `ConfigError` listing every invalid field and aborts
  startup; there is no "run with defaults and hope" path.
- Cross-field rules enforce security invariants: a Discord token requires all
  three allowlists to be non-empty; `ARGUS_PI_TOOLS` must name at least one
  tool.
- Empty strings normalize to `undefined` so unset and blank behave alike.

## Consequences

- Misconfiguration surfaces immediately with an actionable message instead of
  as a runtime surprise.
- The schema is the single source of truth; docs/configuration.md is kept
  in sync with it.
