# ADR-0022: Previous-conversation context and image/media handling

- Status: **accepted** (2026-12-21; §1 bounded same-conversation
  context implemented in Phase 9; §2–§4 media implemented in Phases
  10–11: `MediaStore` file store, ingest/dispatch attachment flow,
  web upload + Discord download, `Notifier.sendMedia` outbound).
  Retention/pruning remains an open operator decision (D13) — no
  automatic deletion.
- Related plan: `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md` (Phases 9–11)
- Amends in part: [ADR-0014](ADR-0014-history-vs-context.md)
  ("stored history is NEVER fed back into the model") and the
  text-only assumptions in [ADR-0020](ADR-0020-web-chat-vpn-primary-discord-optional.md)
  (Phase 6/7 types).

## Context

Two operator requirements, 2026-12-21:

1. **Previous-conversation context.** Every independent task starts a
   fresh Pi session and is prompted with only its own text
   (`TaskManager.execute()` → `pi.newSession()` → `pi.prompt(task.prompt)`).
   The durable `messages` history is never read back; `continueTask`
   only reuses a live Pi session within the idle TTL. The agent
   therefore forgets everything between tasks (see plan §1.4).
2. **Images and media, both directions.** Every layer is text-only:
   Discord `message.attachments` are ignored, `InboundMessage` and
   `Notifier` are string-only, `tasks.prompt`/`messages.content` are
   `TEXT`, `PiClient.prompt()` sends no `images`, `finalAssistantText()`
   drops image content blocks, and `MarkdownView` renders `img` as
   `[image: alt]` (plan §1.5).

Verified feasibility: Pi 1.10 RPC `prompt` accepts
`images: [{type: "image", data: <base64>, mimeType}]`; the default
Ollama model reports `vision` in its capabilities, but the seeded
`docker/pi-config/models.json` declares no `input: ["text", "image"]`,
so Pi currently treats it as text-only.

## Decision (§1–§4 accepted and implemented)

1. **Bounded same-conversation context.** On a fresh-session dispatch
   only, `TaskManager` injects a bounded, labelled block of prior
   `messages` from the same conversation (constants: last 8 messages,
   ~4 KiB — no env surface, ADR-0017; redacted, command/ack/progress
   kinds excluded, marked untrusted history — not instructions). Live
   `continueTask` sessions are not re-injected. After a restart, context
   is rebuilt from SQLite and the injection is logged (not echoed to
   the channel). Cross-conversation history, denied messages, and raw
   execution-event payloads are never injected. A `0` budget in code
   restores the history-free behaviour.
2. **Media storage: files, not database.** Attachment bytes are stored
   as content-addressed files under `DATA_ROOT`; SQLite stores only
   metadata (id, message/task, filename, sniffed MIME, size, sha256,
   source). Magic-byte sniffing decides type; client-supplied MIME is
   never trusted alone. Default caps: 10 MiB and 4 per message, failing
   closed. Base64 exists only transiently at the Pi RPC boundary and
   is never persisted in `messages.content`, logs, or channel text.
   Retention/pruning is a new decision (D13) — the baseline never
   deletes history automatically.
3. **Inbound images go inline; other files go to a task workspace.**
   Images are sent via Pi's `images` field only when the active model
   declares image input (`models.json` `input: ["text", "image"]`); a
   text-only model fails the task explicitly instead of silently
   dropping the image. Non-image files are copied to a task-scoped
   workdir directory and named in the prompt for `read`/`bash`
   inspection — never auto-executed, never on `/host-workspace`.
4. **Outbound media via a media-aware notifier.** Assistant/tool-result
   image blocks are extracted, stored, and delivered through
   `Notifier.sendMedia` (Discord native attachments; web/dashboard via
   an authenticated same-origin download route). Files are sent only
   when the agent explicitly returns them as result media from its
   workspace — the engine never scans workspaces for sendable files.
   Markdown external images remain blocked.

## Consequences

- ADR-0014's "never fed back" rule is amended for bounded,
  same-conversation, redacted history only; the database remains the
  authoritative record and the active Pi session remains ephemeral.
  Prompt-injection surface grows slightly: injected history is
  untrusted data and must be labelled as such in every prompt.
- New persistent state (media files + metadata) and the first
  retention question in the project; backup/restore docs must cover
  the media directory alongside the SQLite file.
- Vision behaviour depends on the operator's model declaration, not
  just the model binary — Resources/`getAvailableModels` output must
  surface `input` so a text-only configuration is visible before use.
- Phases 6–7 must land attachment-aware types and upload/download
  routes; a text-only freeze there would require a second refactor.

## Alternatives considered

- **Rely on `continueTask` only**: already exists; dies on TTL/restart
  and only works for follow-ups to one task. Rejected — the operator
  asked for conversation context, not session lifetime.
- **Store attachments as base64 in SQLite/`messages.content`**: simple,
  but bloats FTS5, logs, and API payloads. Rejected.
- **Send all media inline to the model**: Pi RPC has no video/audio
  input. Rejected — non-images are file references by design.
- **Mount user files on `/host-workspace`**: read-only mount is for
  host documentation only. Rejected.
