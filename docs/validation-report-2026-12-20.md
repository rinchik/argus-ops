# Production-readiness validation report — 2026-12-20

Scope: validation of the Argus Ops baseline (15 commits, HEAD `0ba6658`)
against the production-readiness checklist, using the real containerized Pi
and the existing host Ollama. No models were downloaded, no host
configuration was modified, no new features were added, and no real
infrastructure maintenance operations were executed. All live prompts were
read-only diagnostics (marker echo, `ls`, code-word memory probes).

## Method

- **Mocked tests**: the default Vitest suite (`test/**/*.test.ts` except
  `test/integration/`), using `test/fixtures/mock-pi.mjs` — no real LLM,
  Discord, or network.
- **Live integration tests**: `test/integration/pi-live.test.ts`, gated on
  `ARGUS_INTEGRATION_TESTS=1`, run inside the Compose `test` container
  against the pinned Pi 1.10.0 binary and the host Ollama
  (`http://host.docker.internal:11434`). Skipped by default; not part of
  `npm run verify`.
- **Manual live probes**: ad-hoc Node scripts executed in the production
  image (`docker run --entrypoint node …`) and a production container with
  `ARGUS_API_TOKEN` set.

## Results

| #   | Check                                                        | Method                                                                                         | Result                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Container → host Ollama connectivity                         | Live: `docker run` + `curl /api/tags` from the runtime image                                   | ✅ `host.docker.internal:11434` reachable; model list returned                                                                                                                                                                                                                                                                                          |
| 2   | Model discovery / real inference                             | Live Pi `get_state` + prompt                                                                   | ✅ Model `muse-glimmer-1.5:30b-nvfp4` (provider `ollama`, `openai-completions`, baseUrl `http://host.docker.internal:11434/v1`) resolved; marker prompt answered `ARGUS_LIVE_OK` in ~20s                                                                                                                                                                |
| 3   | Pi RPC execution vs real containerized Pi                    | Live `PiClient` (start probe, `new_session`, `prompt`, `waitForSettled`) + 6 integration tests | ✅ All pass; session ids rotate on `new_session`; disposition `started`; `agent_settled` detected                                                                                                                                                                                                                                                       |
| 4   | Context isolation between independent requests               | Live: set code word → `new_session` → probe                                                    | ✅ Probe answered `UNKNOWN`; code word not leaked                                                                                                                                                                                                                                                                                                       |
| 5   | Context retention during explicit continuation               | Live: set code word → probe in same session                                                    | ✅ Code word retained (`KILOMETER-99`)                                                                                                                                                                                                                                                                                                                  |
| 6   | Persistence of real responses, reasoning, usage, tool events | Live `TaskManager` on temp DB + integration test                                               | ✅ Task `completed` with result, `input_tokens`/`output_tokens` > 0, execution row with usage, `execution_events` contain `tool_execution_start`/`tool_execution_end`/`message_end`/`agent_settled`, reasoning present as `thinking` blocks/`thinking_delta`; user + assistant messages stored; second independent task got a different `pi_session_id` |
| 7   | Tool permission enforcement                                  | Live: `ls` task and `bash` task with `--tools read,grep,find,ls`                               | ✅ `ls` executed (`durationMs` recorded); `bash` produced **no** `tool_execution_start` and the model refused, stating no exec tool is available                                                                                                                                                                                                        |
| 8   | Credential exposure via REST API / Discord                   | Live production container with `ARGUS_API_TOKEN`; mocked unit tests for Discord output         | ✅ `/v1/health` public (200); `/v1/tasks` without token → 401; wrong token → 401; token string absent from response bodies. Discord adapter only sends final text, sanitized errors, and tool-name-only progress (mocked tests). Live redaction test: a fake `sk-…` key in a prompt never appears in persisted event payloads                           |
| 9   | Implementation vs documentation discrepancies                | Code review + live evidence                                                                    | ⚠️ 3 minor issues found and fixed (below)                                                                                                                                                                                                                                                                                                               |

## Defects found and fixed

1. **`/v1/conversations` returned HTTP 200 with an error body on invalid
   query parameters** (all other list endpoints return 400). Fixed in
   `src/api/server.ts`; regression test added to `test/api.test.ts`
   (limit 0 / 201, offset -1 → 400 `invalid_query`).
2. **Dev/test image lacked the Pi binary**, making live integration tests
   impossible in the Compose test profile. Added the same pinned
   `npm install -g @earendil-works/pi-coding-agent@1.10.0` to the `dev`
   stage of the `Dockerfile`.
3. **Documentation drift**: `docs/roadmap.md` test counts (now 137 mocked +
   6 gated live) and an overbroad redaction claim in
   `docs/configuration.md` (API tokens are never logged/echoed rather than
   pattern-redacted) corrected.

Test-only fix: the first live run caught an overly strict assertion in the
new integration test (the model quoted the user's prompt in its refusal).
The assertion now checks the correct invariant — no `bash` execution and an
explicit refusal — and the suite passes 6/6.

## Verification runs (final state)

- `docker compose --profile test run --rm test` → **137 passed, 6 skipped**
  (integration gated off).
- `docker compose --profile test run --rm -e ARGUS_INTEGRATION_TESTS=1 test
npx vitest run test/integration/pi-live.test.ts` → **6 passed**.
- `npm run verify` (format:check, lint, typecheck, test, build) in the
  Compose test container → **exit 0**.
- Production container with `ARGUS_API_TOKEN` → health 200, tasks 401
  without/wrong token, 200 with token, no token leakage in bodies.

## Residual risks / not verified live

- **Real Discord**: no bot token was available; authorization, command
  handling, and output safety are verified by mocked unit tests only.
  First live Discord run remains an operator step
  (`docs/discord-setup.md`).
- **AMD64 build**: platform-compatible; only the native `linux/arm64`
  build was verified (no x86 emulation on Apple Silicon, per constraint).
- **Bearer-token comparison** uses plain string equality (loopback-only
  exposure mitigates; timing-safe compare is a possible hardening follow-up).
- **Redaction** is best-effort pattern matching, not a confidentiality
  guarantee (documented in `docs/security.md`).
- **Reasoning persistence** in the integration test depends on the model
  emitting thinking output; the current default model does, but other
  models may not.
- **API token in `.env`**: copying `.env.example` verbatim sets
  `ARGUS_PI_MODEL=` (empty), which overrides the image default; the empty
  value normalizes to "Pi's own default selection", which resolves to the
  single `models.json` model. Acceptable, but operators should set the
  model explicitly if they want a different default.

## Status

No commit or push was made during this review, per instructions. Changes
are left in the working tree for review: `src/api/server.ts`,
`test/api.test.ts`, `Dockerfile`, `package.json`,
`test/integration/pi-live.test.ts`, `docs/configuration.md`,
`docs/roadmap.md`, and this report.
