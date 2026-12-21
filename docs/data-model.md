# Data model

All operational state lives in a single SQLite database
(`/var/lib/argus/argus.db`, a fixed container path) opened with:

- `journal_mode = WAL` (concurrent readers, single writer)
- `foreign_keys = ON`
- `busy_timeout = 5000`
- `synchronous = NORMAL`
- FTS5 probed at startup; used when available

Schema changes go through ordered, transactional migrations
(`schema_migrations` table records applied versions; each migration and its
version marker run in one transaction). The baseline schema is version 1.

## Entity relationships

```mermaid
erDiagram
    conversations ||--o{ tasks : owns
    conversations ||--o{ messages : contains
    tasks ||--o{ executions : has
    tasks ||--o{ task_status_history : transitions
    tasks ||--o{ approvals : may_require
    tasks ||--o{ messages : produced_by
    executions ||--o{ execution_events : streams
```

## Tables

### conversations

One row per Discord channel (baseline source: `discord`).

| Column                            | Type      | Notes                      |
| --------------------------------- | --------- | -------------------------- |
| `id`                              | TEXT PK   | UUID                       |
| `source`                          | TEXT      | adapter source (`discord`) |
| `channel_id`                      | TEXT      | Discord channel id         |
| `guild_id`                        | TEXT NULL | Discord guild id           |
| `title`                           | TEXT NULL | reserved                   |
| `created_at` / `last_activity_at` | TEXT      | ISO-8601                   |

### tasks

| Column                                                                        | Type                  | Notes                                |
| ----------------------------------------------------------------------------- | --------------------- | ------------------------------------ |
| `id`                                                                          | TEXT PK               | UUID                                 |
| `conversation_id`                                                             | TEXT FK→conversations |                                      |
| `source`                                                                      | TEXT                  |                                      |
| `status`                                                                      | TEXT                  | CHECK in the six lifecycle states    |
| `prompt`                                                                      | TEXT                  | original user text                   |
| `result`                                                                      | TEXT NULL             | final assistant text (completed)     |
| `error`                                                                       | TEXT NULL             | failure reason                       |
| `pi_session_id`                                                               | TEXT NULL             | Pi session used for the execution    |
| `model`                                                                       | TEXT NULL             | model id reported by Pi at dispatch  |
| `follow_up_count`                                                             | INTEGER               | continuations spawned from this task |
| `created_at` / `started_at` / `finished_at`                                   | TEXT NULL             | ISO-8601                             |
| `duration_ms`                                                                 | INTEGER NULL          |                                      |
| `input_tokens` / `output_tokens` / `cache_read_tokens` / `cache_write_tokens` | INTEGER NULL          | usage from Pi events                 |

Indexes: `status`, `conversation_id`, `created_at`.

### task_status_history

Append-only audit trail: `task_id` FK, `from_status`, `to_status`, `reason`,
`at`. Indexed by `task_id`. Every state transition (including restart
recovery) is recorded here.

### executions

One row per dispatch attempt: `task_id` FK, `pi_session_id`, `model`,
`status` CHECK in (`running`,`completed`,`failed`,`cancelled`,`interrupted`),
timestamps, `duration_ms`, token usage, `error`. Indexed by `task_id`.

### execution_events

Incremental stream of structured Pi RPC session events, persisted **during**
the run (not at completion): `execution_id` FK, `seq` (per-execution
sequence, `UNIQUE(execution_id, seq)`), `event_type`, `payload` (JSON),
`created_at`. Payloads pass through the redactor when
secret redaction (always on). Indexed by `execution_id`.

### approvals

Reserved for the future approval workflow. Columns: `task_id` FK NULL,
`action`, `status` CHECK in (`pending`,`approved`,`denied`), `details`,
`requested_at`, `decided_at`, `decided_by`. Store methods exist
(create/decide/list), but no baseline flow creates approvals yet.

### messages

Conversation transcript: `conversation_id` FK, `task_id` FK NULL (user
messages reference their task; assistant messages are appended on
completion), `role` CHECK in (`user`,`assistant`,`system`), `content`,
`created_at`. Indexed by `conversation_id`.

Migration v2 (ADR-0018, Phases 1–2) adds nullable attribution columns:
`direction` (`inbound`/`outbound`), `kind`
(`task`/`command`/`ack`/`result`/`error`/`progress`/`denied`/`system`),
`sender_id`, `sender_display_name`, `external_message_id`
(channel-native message id), and `sent_at` (sender-side timestamp,
distinct from `created_at` = persisted time). Channel-agnostic by
construction. Every authorised inbound message and every outbound
reply is recorded (command-only interactions use `task_id = NULL`);
denied messages record nothing (plan D2 default). Pre-v2 rows are
backfilled from `role`. FTS5 indexing is unchanged: all content,
including control-command text, remains searchable.

### message_attachments

Attachment metadata for inbound (Discord/web upload) and outbound
(result-image) media (Phases 10–11, ADR-0022): `id` (content-addressed
sha256 + extension), `message_id` FK, `task_id` FK NULL, `filename`
(sanitized), sniffed `mime_type`, `size_bytes`, `sha256`, `source`,
`created_at`. Attachment bytes live as files under
`/var/lib/argus/media/`, never in `messages.content` or this table.
`Store.createAttachment`/`listAttachmentsForMessage`/
`listAttachmentsForTask` are the writers/readers; `GET
/v1/conversations/:id/messages` enriches each item with its
attachments. No automatic pruning (D13 open).

### messages_fts (conditional)

External-content FTS5 virtual table over `messages.content`, created only
when the SQLite build supports FTS5, with AFTER INSERT / AFTER DELETE sync
triggers. Message search uses `MATCH` when the index exists and falls back
to case-insensitive `LIKE` otherwise.

## Lifecycle and recovery semantics

- Status transitions are written inside the same transaction as the row
  update, so history and state never diverge.
- On startup, `recoverAfterRestart()` (single transaction):
  - `running` tasks → `interrupted` (never auto-replayed);
  - `queued` tasks → re-enqueued in the in-memory queue.
- No automatic deletion or pruning of any table. Growth management is an
  operator decision (see docs/deployment.md backup section).

## Backup and integrity

- The database is a single file; a consistent copy can be taken with
  `VACUUM INTO '<path>'` (works on a live WAL database) or by copying the
  file together with its `-wal`/`-shm` sidecars while the service is
  stopped. See docs/deployment.md.
- `PRAGMA integrity_check` is a recommended post-restore verification.
