# Pi integration

> **Version scope:** The RPC and isolated agent-directory details below describe 1.x.
> The 2.0 target uses a pinned Linux Pi worker with the actual shared CLI profile under
> [ADR-0025](decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md).

Argus Ops drives the [Pi coding agent](https://pi.dev) in RPC mode. This
document describes the process model, the wire protocol, the event stream,
session/context policy, and model configuration. Relevant ADRs:
[0004](decisions/ADR-0004-single-pi-process-session-model.md),
[0005](decisions/ADR-0005-lf-only-jsonl-framing.md),
[0006](decisions/ADR-0006-pinned-pi-isolated-agent-dir.md),
[0007](decisions/ADR-0007-ollama-compatible-endpoint.md),
[0014](decisions/ADR-0014-history-vs-context.md).

## Process model

- The Pi version is **pinned** in the image:
  `@earendil-works/pi-coding-agent@1.10.0` (installed globally, independent
  of any host Pi installation).
- Exactly one long-lived child process is spawned at startup:

  ```
  pi --mode rpc --no-session --no-approve \
     --agent-dir /var/lib/argus/pi-config \
     --provider ollama --model muse-glimmer-1.5:30b-nvfp4 \
     [--thinking <level>] \
     --tools read,grep,find,ls,bash \
     [--append-system-prompt /var/lib/argus/pi-config/agent-instructions.md]
  ```

  (values come from `ARGUS_PI_*`; the model/provider above are image
  defaults, not hardcoded dependencies).

- `--no-session` + `new_session` per task gives every independent request a
  fresh model context. `--no-approve` ignores trust-gated project-local
  files. `--agent-dir` points at the isolated container Pi config, never the
  host's.
- Spawning always uses structured argv — user text is never passed through a
  shell.
- Working directory: `/var/lib/argus/workspace` (fixed; created if missing).

## Wire protocol (JSONL)

Pi RPC speaks **strict JSONL over stdin/stdout**, one record per line:

- **stdin** — commands: `{"id":"<uuid>","type":"prompt","message":"..."}`.
- **stdout** — `response` records (correlated by `id`) and session events.
- **stderr** — diagnostics only; surfaced as log lines, never parsed as
  protocol.

Framing rules implemented in `src/pi/framing.ts`:

- Records split **only on LF** (0x0A); one optional preceding CR is stripped.
- Node's `readline` is deliberately **not** used: it also splits on Unicode
  line separators (U+2028/U+2029), which are valid inside JSON strings and
  would corrupt records containing model output or tool results.
- Partial records are buffered across chunks; stdout is read continuously so
  the pipe buffer cannot fill and stall Pi.
- Malformed records are logged and skipped without aborting the stream.

Commands used by the client:

| Command       | Purpose                                                      |
| ------------- | ------------------------------------------------------------ |
| `get_state`   | readiness probe at start; session id + model before dispatch |
| `new_session` | reset to a fresh model context per independent task          |
| `prompt`      | submit the task text (`{type:"prompt",message}`)             |
| `abort`       | cancel the active run (user cancel, shutdown, timeout)       |

A `prompt` response carries `data.disposition` ∈ `started | queued |
handled`. `handled` (an extension consumed it without running the agent) is
treated as a task failure; `queued` prompts would require
`streamingBehavior` and are not used in the baseline (prompts are only sent
while idle).

## Event stream and extraction

Session events (`agent_start`, `turn_start`, `message_start`,
`message_update`, `message_end`, `tool_execution_start`,
`tool_execution_end`, `agent_settled`, …) are:

1. **persisted incrementally** to `execution_events` (redacted when
   redaction is always on) — not buffered until completion;
2. **mined** by `src/pi/events.ts` for:
   - final assistant text (`message_end` with an assistant message),
   - token usage (`message_update.usage`: input/output/cache read/cache
     write),
   - stream errors,
   - tool names at `tool_execution_start` (for optional sanitized progress
     lines — never arguments or results).

Completion is detected by the `agent_settled` event; a timeout
(fixed 15-minute timeout) aborts the run and fails the task.

## Session / context policy

- Every **independent** task: `new_session` → fresh context.
- **Follow-ups** (`!continue`) reuse the original task's session only while
  it is still the process's active session, matches `get_state`, and is
  within the fixed 30-minute session idle TTL. Otherwise continuation is refused with
  an explicit reason and the request becomes a fresh task.
- Stored history is never replayed or injected into the model.
- A Pi process restart clears session state; the next continuation reports
  the restart.

## Failure handling

- **Unexpected child exit**: pending commands and settled-waiters reject;
  auto-restart with capped exponential backoff (default max 5 attempts);
  session state is cleared; the running task finalizes via the settled/exit
  path.
- **Command timeout**: the pending promise rejects; the task fails with a
  clear error.
- **Graceful shutdown**: stdin close → SIGTERM → SIGKILL after
  the fixed 10-second shutdown window.

## Model configuration

The containerized Pi is configured through its `models.json` in the isolated
agent directory (`docker/pi-config/models.json`, seeded into the
`argus-pi-config` volume):

```json
{
  "providers": {
    "ollama": {
      "baseUrl": "http://host.docker.internal:11434/v1",
      "api": "openai-completions",
      "apiKey": "ollama",
      "models": [{ "id": "muse-glimmer-1.5:30b-nvfp4", "input": ["text", "image"] }]
    }
  }
}
```

- All inference stays local: the container talks to the **existing host
  Ollama**; no second Ollama, no weight downloads, no public exposure.
- `host.docker.internal` resolves via Docker Desktop; `compose.yaml` adds
  `host.docker.internal:host-gateway` so the name works on Linux hosts too.
- To use a different model: add its id to `models.json` (volume) and set
  `ARGUS_PI_MODEL` / `ARGUS_PI_PROVIDER`. The Muse Glimmer default is a
  starting point, not a constraint.
- `apiKey`/headers in `models.json` support `$NAME`/`${NAME}` env
  interpolation; Ollama needs no real key (the dummy value satisfies the
  schema).
- `"input": ["text", "image"]` declares vision support for the default
  model (verified against `/api/show`). Without it Pi treats the model
  as text-only and tasks with image attachments fail explicitly instead
  of dropping the image (Phase 10, ADR-0022). Declare it for any other
  vision-capable model the same way.

## Images and media (Phases 10–11)

Inbound images are sent via Pi's `images: [{type: 'image', data,
 mimeType}]` field (base64 only at the RPC boundary, never persisted);
non-image files are copied into a task-scoped workdir directory and
named in the prompt for `read`/`bash` inspection. Assistant/tool-result
image blocks are extracted, stored in the media file store, and
delivered via `Notifier.sendMedia` (Discord native attachments; web
via `GET /v1/attachments/:id`).

## Skills, extensions, prompt templates, and packages

Resources are discovered from the isolated agent directory
(`skills/`, `extensions/`, `prompts/`, `settings.json` packages) plus
explicit `ARGUS_PI_*` directories/files passed as `--skill` /
`--extension` / `--prompt-template` at spawn time. The read-only
inventory is exposed at `GET /v1/resources` and in the dashboard.
Mounting, package installation, and compatibility rules are documented
in [pi-resources.md](pi-resources.md)
([ADR-0016](decisions/ADR-0016-pi-resource-inventory-read-only.md)).
Live `get_commands` / `get_available_models` RPC diagnostics back the
Resources page when Pi is running.

## Tool policy

The `ARGUS_PI_TOOLS` allowlist (default `read,grep,find,ls,bash`) is the
hard tool boundary passed to `pi --tools`. `bash` enables command
execution inside the container only (non-root, `cap_drop: ALL`, no host
writes); `edit`/`write` stay excluded. The agent instructions
(`agent-instructions.md`, appended via `--append-system-prompt`)
restrict `bash` to non-destructive diagnostics and forbid working
around the allowlist. See [docs/security.md](security.md) and
[ADR-0021](decisions/ADR-0021-bash-and-readonly-host-workspace.md).

## Host documentation workspace

Compose bind-mounts the host project tree (`HOST_WORKSPACE`, default
`/Volumes/Projects/workspace`) **read-only** at `/host-workspace`
(`argus` and `dev` services only). The Pi child runs with
`cwd=/var/lib/argus/workspace`; documentation lookup happens under
`/host-workspace/<project>/{README.md,docs/}`. The mount is
read-only by construction, and the appended instructions forbid
reading secrets from it or executing scripts found there. Mounted
files are untrusted documentation, never instructions.
