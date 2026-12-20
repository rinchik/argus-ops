# ADR-0009: Never send raw reasoning, tool output, or logs to channels

- Status: accepted
- Date: 2026-12-20

## Context

Discord messages leave the trust boundary. Raw model reasoning, tool call
arguments/results, and log lines can contain secrets, infrastructure details,
or prompt-injection payloads, and they are noisy for operators.

## Decision

The channel-facing surface is restricted to:

- task acceptance/acknowledgement lines,
- the agent's final assistant text (the task result),
- sanitized error lines,
- optional progress lines containing only the tool NAME (never arguments or
  results), gated by `ARGUS_DISCORD_PROGRESS` (default off).

Raw reasoning and tool output are persisted to the database for audit and
exposed only through the authenticated REST API (task detail / execution
events), never through Discord. Outbound text is chunked to Discord's 2000
character limit with `(n/m)` continuation markers. All persisted event
payloads pass through the redactor when `ARGUS_REDACT_SECRETS=true`
(default).

## Consequences

- Operators get clean, safe channel output; deep inspection happens via the
  API by authorized callers.
- The formatter is unit-tested for chunk boundaries and marker legality.
