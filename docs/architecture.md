> **Discord retired (Phase 10):** the `src/discord` adapter, Discord
> configuration, and active UI surfaces were removed after the local
> web console passed acceptance. Diagrams below are historical 1.x
> evidence; current architecture is the native bridge/relay/worker
> topology in ADR-0025/0026.

# Architecture

> **Version scope:** This document describes implemented 1.x architecture. The approved but
> unimplemented 2.0 containerized Pi worker, Pi Web adoption, and VPN-only architecture are governed by
> [ADR-0025](decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) and the
> [active roadmap](../application_roadmap/README.md).

Argus Ops is a single-process Node.js application (TypeScript, ESM) with a
small set of well-separated modules. This document describes the components,
the data flow, the task lifecycle, and the session/context model.

## Component overview

```mermaid
flowchart LR
    subgraph Host[Host machine]
        Ollama[Ollama<br/>local inference<br/>:11434]
        subgraph Container[argus-ops container]
            Discord[Discord adapter<br/>src/discord]
            Authz[Authorization<br/>deny-by-default]
            Commands[Command parser<br/>!status !abort !continue !help]
            Queue[Durable task queue<br/>src/tasks/queue]
            Manager[Task lifecycle manager<br/>src/tasks/manager]
            Sessions[Session / continuation<br/>policy src/sessions]
            PiClient[Pi RPC client<br/>src/pi/client]
            Pi[pi --mode rpc --no-session<br/>pinned 1.12.0]
            Store[(SQLite WAL<br/>src/db/store)]
            API[REST API /v1 + dashboard<br/>src/api/server + web/]
            Metrics[Prometheus metrics<br/>src/metrics]
        end
    end
    DiscordBot[Discord API<br/>outbound WS only]
    Operator[Operator browser<br/>dashboard + curl]

    DiscordBot <-->|gateway WebSocket| Discord
    Discord --> Authz --> Commands --> Manager
    Manager --> Queue
    Manager --> Sessions
    Manager --> PiClient --> Pi
    Pi <-->|JSONL stdin/stdout| PiClient
    Pi -->|HTTP /v1| Ollama
    Manager --> Store
    Discord --> Store
    API --> Store
    API --> Metrics
    Operator -->|loopback-only HTTP| API
```

Module boundaries are strict:

- `src/discord/adapter.ts` is the **only** module that imports `discord.js`.
- `src/pi/` is the only module that spawns or talks to the agent process.
- `src/db/store.ts` is the only module that writes to SQLite.
- `src/app.ts` is the composition root; it wires everything and owns ordered
  graceful shutdown. `src/index.ts` only handles signals and process exit.

## Message → task → outcome flow

```mermaid
sequenceDiagram
    participant U as Discord user
    participant D as Discord adapter
    participant M as Task manager
    participant S as Session manager
    participant P as Pi RPC client
    participant A as Pi agent
    participant DB as SQLite

    U->>D: message (guild/channel/user)
    D->>D: ignore bots; check allowlists (fail closed)
    alt denied
        D-->>D: log at debug; stay silent
    else allowed
        D->>DB: get-or-create conversation
        alt control command
            D-->>U: !status / !abort / !continue / !help result
        else plain text
            D->>M: submit(prompt)
            M->>DB: create task (queued) + user message
            M-->>U: "Task <id> accepted and queued."
            M->>M: dequeue (concurrency 1 baseline)
            M->>P: new_session (fresh context per task)
            M->>P: get_state → pi_session_id, model
            M->>DB: task → running; create execution
            M->>P: prompt(text)
            P->>A: {"type":"prompt",...}
            loop streamed session events
                A-->>P: message_update / tool_execution / ...
                P-->>M: event
                M->>DB: append execution event (redacted, incremental)
                opt progress enabled
                    M-->>U: "Running tool: <name>" (sanitized)
                end
            end
            A-->>P: agent_settled
            M->>DB: task → completed/failed/cancelled + final text
            M-->>U: result (chunked ≤2000 chars) or error line
        end
    end
```

## Task lifecycle state machine

```mermaid
stateDiagram-v2
    [*] --> queued: submit()
    queued --> running: dispatched
    queued --> cancelled: abort while queued
    running --> completed: settled with response
    running --> failed: error / timeout / no response
    running --> cancelled: abort while running
    running --> interrupted: graceful shutdown
    note right of running
        On process restart:
        running -> interrupted (never auto-replayed)
        queued tasks are re-enqueued
    end note
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
    interrupted --> [*]
```

Every transition is written to `task_status_history` with an optional reason.
Recovery after an unexpected termination is described in
[ADR-0010](decisions/ADR-0010-task-lifecycle-recovery.md).

## Session and context model

Persistent history and active model context are deliberately separate
concerns ([ADR-0014](decisions/ADR-0014-history-vs-context.md)):

- **Every independent task** issues a Pi `new_session` command before its
  prompt — a fresh model context each time. Historical tool calls and
  reasoning are never replayed. Since Phase 9 (ADR-0022 in part), the
  prompt is preceded by a bounded, redacted, kind-filtered block of
  prior messages from the _same_ conversation (last 8, ~4 KiB,
  `src/tasks/context.ts`), labelled as untrusted history, not
  instructions; a load failure dispatches without history. Live
  continuations are never re-injected.
- **Follow-ups** (`!continue <taskId> <text>`) reuse the original task's
  session only while it is still the process's active session, matches what
  Pi reports via `get_state`, and is within the idle TTL
  (fixed 30-minute TTL). Otherwise continuation is refused with an
  explicit reason (expired / process restarted / no active session) and the
  request is submitted as a fresh task instead.
- A Pi process restart clears session state; the next continuation attempt
  reports the restart.

## Pi RPC integration

`src/pi/client.ts` owns one long-lived child process
(`pi --mode rpc --no-session --no-approve --agent-dir <dir> ...`) with:

- **Structured argv only** — Discord text is never interpolated into a shell
  or into command strings; prompts travel as JSON records over stdin.
- **Strict LF-only JSONL framing** (`src/pi/framing.ts`) — records split only
  on LF, immune to U+2028/U+2029 inside strings (see
  [ADR-0005](decisions/ADR-0005-lf-only-jsonl-framing.md)).
- **Correlated commands** — every request carries a UUID; responses match by
  `id`; timeouts reject the pending promise.
- **Auto-restart** — unexpected exits trigger capped exponential backoff
  restarts (default max 5 attempts); each restart clears session state.
- **Graceful shutdown** — stdin close, then SIGTERM, then SIGKILL after
  the fixed 10-second shutdown window.

Event extraction (`src/pi/events.ts`) pulls final assistant text, usage
stats, stream errors, and tool-start names out of the session event stream;
raw events are persisted in full (redacted) for audit.

## Storage

SQLite in WAL mode is the authoritative store; see
[docs/data-model.md](data-model.md). Key properties: foreign keys on,
transactional migrations, FTS5 message search with graceful degradation,
incremental event persistence during streaming.

## REST API

Read-only, versioned `/v1` surface with zod-validated inputs and consistent
error bodies; see [docs/api.md](api.md). The API never mutates state in the
baseline — task submission happens through the Discord adapter.

## Startup and shutdown

Startup (`src/app.ts`): load+validate config → open database + migrate →
create sessions/queue/manager → start Pi client (RPC handshake via
`get_state`) → start API → optionally start Discord adapter → dispatch queued
tasks (after restart recovery).

Shutdown (SIGINT/SIGTERM or `docker stop`), in order: close the API
(no new requests) → abort the active execution and wait up to 10s for
durable finalization → close Pi (stdin → SIGTERM → SIGKILL) → stop the
Discord client → close the database → exit.
Observed in production smoke tests: full shutdown completes in milliseconds
to low seconds.

## Dashboard

The React dashboard (`web/`) is a static build served by Fastify from
`dist/web` on the same origin as `/v1` (ADR-0015). It is read-only and
drives only the extended read-only API (overview, executions, audit,
analytics, resources, SSE stream). Pi resources (skills, extensions,
prompt templates, packages) are inventoried read-only by
`src/pi/resources.ts` from the isolated agent directory and configured
directories (ADR-0016).
