# ADR-0011: Bespoke redacting JSON logger (no pino)

- Status: accepted
- Date: 2026-12-20

## Context

The brief requires structured logging with redaction of secrets. A general
logging framework (pino) was considered and removed: its redaction paths and
transport ecosystem add dependencies and surface area without meeting a
requirement the app cannot meet with ~100 lines of purpose-built code.

## Decision

Implement a minimal JSON logger (`src/logging/logger.ts`):

- one JSON object per line: `time`, `level`, `service`, plus structured
  fields and `msg`;
- levels `fatal/error/warn/info/debug/trace` with a configured threshold;
- child loggers with a `component` field;
- optional file output (`ARGUS_LOG_FILE`) in addition to stdout;
- a best-effort secret redactor (`src/logging/redact.ts`) applied to string
  field values when `ARGUS_REDACT_SECRETS=true`: masks values that look like
  tokens/keys/passwords, bearer headers, and Discord tokens.

Redaction is explicitly documented as best-effort obfuscation, NOT a
confidentiality guarantee (see docs/security.md).

## Consequences

- Fewer dependencies; the redaction behavior is fully under our control and
  unit-tested.
- Log shipping/aggregation is the operator's concern (stdout is JSON).
