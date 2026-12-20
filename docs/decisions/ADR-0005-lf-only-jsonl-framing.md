# ADR-0005: Strict LF-only JSONL framing (no readline)

- Status: accepted
- Date: 2026-12-20

## Context

Pi's RPC protocol is strict JSONL: one JSON record per line, newline-delimited.
Node's `readline` module splits on additional Unicode line boundaries
(U+2028 LINE SEPARATOR, U+2029 PARAGRAPH SEPARATOR, and others). Those
characters are valid _inside_ JSON strings, so using readline would corrupt
records whenever model output or tool results contain them. The Pi RPC docs
explicitly warn about this.

## Decision

Implement a custom `JsonlFramer` (`src/pi/framing.ts`) that:

- splits records only on LF (0x0A), stripping one optional preceding CR;
- never treats U+2028/U+2029 or other Unicode separators as boundaries;
- buffers partial records across chunks (stdout chunks split anywhere);
- reports malformed records as `parse_error` without aborting the stream;
- reads stdout continuously so the pipe buffer cannot fill and stall Pi.

Diagnostics from the child go to stderr and are surfaced as log lines, never
mixed into protocol parsing.

## Consequences

- Protocol parsing is immune to adversarial or accidental Unicode content in
  model output (including prompt-injected content).
- The framer is pure and unit-tested with adversarial fixtures
  (test/pi-framing.test.ts).
