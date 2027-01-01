import type Database from 'better-sqlite3';

/**
 * Ordered, versioned schema migrations.
 *
 * Each migration runs inside a transaction together with its version-marker
 * insert, so a failed migration leaves the database exactly as it was.
 */

export interface Migration {
  readonly version: number;
  readonly name: string;
  up(db: Database.Database, opts: { fts5: boolean }): void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'baseline',
    up(db, { fts5 }) {
      db.exec(`
        CREATE TABLE conversations (
          id TEXT PRIMARY KEY,
          source TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          guild_id TEXT,
          title TEXT,
          created_at TEXT NOT NULL,
          last_activity_at TEXT NOT NULL
        );

        CREATE TABLE tasks (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES conversations(id),
          source TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled','interrupted')),
          prompt TEXT NOT NULL,
          result TEXT,
          error TEXT,
          pi_session_id TEXT,
          model TEXT,
          follow_up_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          started_at TEXT,
          finished_at TEXT,
          duration_ms INTEGER,
          input_tokens INTEGER,
          output_tokens INTEGER,
          cache_read_tokens INTEGER,
          cache_write_tokens INTEGER
        );
        CREATE INDEX idx_tasks_status ON tasks(status);
        CREATE INDEX idx_tasks_conversation ON tasks(conversation_id);
        CREATE INDEX idx_tasks_created ON tasks(created_at);

        CREATE TABLE task_status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL REFERENCES tasks(id),
          from_status TEXT,
          to_status TEXT NOT NULL,
          reason TEXT,
          at TEXT NOT NULL
        );
        CREATE INDEX idx_task_status_history_task ON task_status_history(task_id);

        CREATE TABLE executions (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL REFERENCES tasks(id),
          pi_session_id TEXT,
          model TEXT,
          status TEXT NOT NULL CHECK (status IN ('running','completed','failed','cancelled','interrupted')),
          started_at TEXT NOT NULL,
          finished_at TEXT,
          duration_ms INTEGER,
          input_tokens INTEGER,
          output_tokens INTEGER,
          cache_read_tokens INTEGER,
          cache_write_tokens INTEGER,
          error TEXT
        );
        CREATE INDEX idx_executions_task ON executions(task_id);

        CREATE TABLE execution_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          execution_id TEXT NOT NULL REFERENCES executions(id),
          seq INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(execution_id, seq)
        );
        CREATE INDEX idx_execution_events_execution ON execution_events(execution_id);

        CREATE TABLE approvals (
          id TEXT PRIMARY KEY,
          task_id TEXT REFERENCES tasks(id),
          action TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending','approved','denied')),
          details TEXT,
          requested_at TEXT NOT NULL,
          decided_at TEXT,
          decided_by TEXT
        );
        CREATE INDEX idx_approvals_task ON approvals(task_id);

        CREATE TABLE messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id TEXT NOT NULL REFERENCES conversations(id),
          task_id TEXT REFERENCES tasks(id),
          role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
          content TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_messages_conversation ON messages(conversation_id);
      `);

      if (fts5) {
        db.exec(`
          CREATE VIRTUAL TABLE messages_fts USING fts5(
            content,
            content='messages',
            content_rowid='id'
          );
          CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
          END;
          CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content)
              VALUES ('delete', old.id, old.content);
          END;
        `);
      }
    },
  },
  {
    // Phase 1 (ADR-0018): attribute every interaction — who sent what and
    // when — without Discord-specific columns. Nullable/additive only, so
    // existing rows and TaskManager paths keep working; pre-v2 rows are
    // backfilled from `role` (direction/kind) and left sender-less.
    version: 2,
    name: 'message-attribution',
    up(db) {
      db.exec(`
        ALTER TABLE messages ADD COLUMN direction TEXT
          CHECK (direction IN ('inbound','outbound'));
        ALTER TABLE messages ADD COLUMN kind TEXT
          CHECK (kind IN ('task','command','ack','result','error','progress','denied','system'));
        ALTER TABLE messages ADD COLUMN sender_id TEXT;
        ALTER TABLE messages ADD COLUMN sender_display_name TEXT;
        ALTER TABLE messages ADD COLUMN external_message_id TEXT;
        ALTER TABLE messages ADD COLUMN sent_at TEXT;
        CREATE INDEX idx_messages_kind ON messages(kind);

        -- Reserved for Phase 10 (media): attachment bytes live in files
        -- under DATA_ROOT, never in messages.content. Created now so the
        -- attribution schema is not frozen text-only.
        CREATE TABLE message_attachments (
          id TEXT PRIMARY KEY,
          message_id INTEGER NOT NULL REFERENCES messages(id),
          task_id TEXT REFERENCES tasks(id),
          filename TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          source TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_message_attachments_message ON message_attachments(message_id);

        UPDATE messages SET direction = CASE WHEN role = 'user' THEN 'inbound' ELSE 'outbound' END,
          kind = CASE role WHEN 'user' THEN 'task' WHEN 'assistant' THEN 'result' ELSE 'system' END
          WHERE direction IS NULL;
      `);
    },
  },
  {
    version: 3,
    name: 'auth-identity',
    up(db) {
      db.exec(`
        -- Single owner credential (task 02.1). Only a scrypt hash
        -- is stored; the plaintext password never reaches the DB.
        CREATE TABLE owner_credentials (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          password_hash TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        -- Hashed browser sessions (task 02.1). The raw token is
        -- only ever in the client cookie; the DB stores its hash.
        CREATE TABLE browser_sessions (
          id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          idle_expires_at TEXT NOT NULL,
          absolute_expires_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE INDEX idx_browser_sessions_token_hash ON browser_sessions(token_hash);

        -- Safe auth audit metadata only: event kinds and coarse
        -- outcomes. Never passwords, tokens, or hashes.
        CREATE TABLE auth_audit (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event TEXT NOT NULL,
          created_at TEXT NOT NULL,
          detail TEXT
        );
        CREATE INDEX idx_auth_audit_created ON auth_audit(created_at);
      `);
    },
  },
  {
    version: 4,
    name: 'bridge-enrollments',
    up(db) {
      db.exec(`
        -- Bridge identity enrollment (task 03.3). Keyed by the
        -- SHA-256 fingerprint of the peer certificate; roles are
        -- separate per channel and never interchangeable.
        CREATE TABLE bridge_identities (
          fingerprint TEXT PRIMARY KEY,
          role TEXT NOT NULL CHECK (role IN ('bridge-client', 'execution-client', 'execution-server')),
          label TEXT NOT NULL,
          worker_id TEXT,
          epoch INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE INDEX idx_bridge_identities_role ON bridge_identities(role);
      `);
    },
  },
  {
    version: 5,
    name: 'bridge-delivery',
    up(db) {
      db.exec(`
        -- Durable command journal (task 03.4). A command is
        -- claimed once, acked once, and completed once; expiry
        -- makes it unavailable rather than replayable.
        CREATE TABLE bridge_commands (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          op TEXT NOT NULL,
          payload_digest TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          epoch INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'claimed', 'started', 'done', 'expired')),
          claimed_by TEXT,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          acked_at TEXT,
          completed_at TEXT,
          response_digest TEXT
        );
        CREATE INDEX idx_bridge_commands_status ON bridge_commands(status, created_at);

        -- Event journal keyed by (run_id, cursor). Retries with
        -- the same digest are idempotent; a different digest at
        -- the same cursor is a conflict and is denied.
        CREATE TABLE bridge_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id TEXT NOT NULL,
          cursor INTEGER NOT NULL,
          type TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          digest TEXT NOT NULL,
          epoch INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (run_id, cursor)
        );
        CREATE INDEX idx_bridge_events_run ON bridge_events(run_id, cursor);
      `);
    },
  },
  {
    version: 6,
    name: 'approval-grants',
    up(db) {
      // Additive 2.0 grant fields (task 04.5). Historical rows
      // keep NULLs and remain readable; only rows with a digest,
      // epoch, run scope, and expiry are consumable.
      db.exec(`
        ALTER TABLE approvals ADD COLUMN action_digest TEXT;
        ALTER TABLE approvals ADD COLUMN epoch INTEGER;
        ALTER TABLE approvals ADD COLUMN run_id TEXT;
        ALTER TABLE approvals ADD COLUMN expires_at TEXT;
        ALTER TABLE approvals ADD COLUMN consumed_at TEXT;
      `);
    },
  },
  {
    version: 7,
    name: 'profile-ownership',
    up(db) {
      // Single-row controller ownership journal (task 04.8).
      // Monotonic epoch; state is released/browser/cli/uncertain.
      db.exec(`
        CREATE TABLE profile_ownership (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          state TEXT NOT NULL CHECK (state IN ('released', 'browser', 'cli', 'uncertain')),
          epoch INTEGER NOT NULL DEFAULT 0,
          nonce_hash TEXT,
          owner TEXT,
          updated_at TEXT NOT NULL
        );
        INSERT INTO profile_ownership (id, state, epoch, updated_at)
          VALUES (1, 'released', 0, datetime('now'));
      `);
    },
  },
  {
    version: 8,
    name: 'native-sessions',
    up(db) {
      // Stable Argus<->Pi native session mapping (task 05.1).
      // Opaque refs hide native ids/paths from clients; lineage
      // is preserved via parent_native_id.
      db.exec(`
        CREATE TABLE native_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          native_id TEXT NOT NULL UNIQUE,
          ref TEXT NOT NULL UNIQUE,
          title TEXT,
          project_scope TEXT,
          parent_native_id TEXT,
          busy INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_native_sessions_project ON native_sessions(project_scope);
      `);
    },
  },
  {
    version: 9,
    name: 'task-idempotency',
    up(db) {
      // Idempotency keys for native chat submissions (task 05.2).
      db.exec(`
        CREATE TABLE task_idempotency (
          key TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 10,
    name: 'bridge-heartbeats',
    up(db) {
      // Track whether the relay has recently contacted the controller (04.9e2).
      db.exec(`
        CREATE TABLE bridge_heartbeats (
          worker_id TEXT PRIMARY KEY,
          epoch INTEGER NOT NULL,
          last_seen_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 11,
    name: 'bridge-command-response-body',
    up(db) {
      // Acked worker response bodies, so read-only SSH
      // diagnostics can report results to the browser (09.0b).
      db.exec(`ALTER TABLE bridge_commands ADD COLUMN response_body TEXT;`);
    },
  },
  {
    version: 12,
    name: 'task-thinking-level',
    up(db) {
      // Browser-selected thinking level for native turns (09.0c3).
      db.exec(`ALTER TABLE tasks ADD COLUMN thinking_level TEXT;`);
    },
  },
  {
    version: 13,
    name: 'app-preferences',
    up(db) {
      // Durable Argus-owned preferences (e.g. the default
      // title-generation model, P.4c); never Pi profile data.
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_preferences (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 14,
    name: 'bridge-command-rejection-reason',
    up(db) {
      // Sanitized worker rejection reason (CHAT_CORE_REPAIR C.1/C.2):
      // lets callers distinguish a missing session file from a
      // worker timeout or rejected operation instead of a bare
      // 'expired' status. Existing rows keep NULL.
      db.exec(`ALTER TABLE bridge_commands ADD COLUMN error TEXT;`);
    },
  },
  {
    version: 15,
    name: 'task-model-provider',
    up(db) {
      // Explicit provider for a task's model (chat reliability
      // recovery R.3). Model IDs may contain `/`, so the
      // provider is stored separately and never re-derived by
      // splitting the ID. Existing rows keep NULL.
      db.exec(`ALTER TABLE tasks ADD COLUMN provider TEXT;`);
    },
  },
  {
    version: 16,
    name: 'native-session-archived-at',
    up(db) {
      // Durable archive marker (R.14a): the worker renames the
      // native file, but the Argus catalog row must record that
      // confirmation so archived sessions disappear from lists
      // and detail reads after refresh/restart, while the row
      // itself (history, tasks, metrics, audit) is preserved.
      // NULL means not (confirmed) archived.
      db.exec(`ALTER TABLE native_sessions ADD COLUMN archived_at TEXT;`);
    },
  },
  {
    version: 17,
    name: 'approvals-pending-expiry-index',
    up(db) {
      // Expiry sweeps and pending-only listings (recovery §4)
      // filter on status + expires_at; index keeps the 2s
      // banner poll from scanning decision history. The
      // status CHECK must also admit 'expired', which SQLite
      // cannot ALTER, so rebuild the table preserving all
      // columns (including later grant columns) and indexes.
      db.exec(`
        CREATE TABLE approvals_expired_rebuild (
          id TEXT PRIMARY KEY,
          task_id TEXT REFERENCES tasks(id),
          action TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired')),
          details TEXT,
          requested_at TEXT NOT NULL,
          decided_at TEXT,
          decided_by TEXT,
          action_digest TEXT,
          epoch INTEGER,
          run_id TEXT,
          expires_at TEXT,
          consumed_at TEXT
        );
        INSERT INTO approvals_expired_rebuild
          (id, task_id, action, status, details, requested_at, decided_at, decided_by,
           action_digest, epoch, run_id, expires_at, consumed_at)
          SELECT id, task_id, action, status, details, requested_at, decided_at, decided_by,
                 action_digest, epoch, run_id, expires_at, consumed_at FROM approvals;
        DROP TABLE approvals;
        ALTER TABLE approvals_expired_rebuild RENAME TO approvals;
        CREATE INDEX IF NOT EXISTS idx_approvals_task ON approvals(task_id);
        CREATE INDEX IF NOT EXISTS idx_approvals_status_expires ON approvals(status, expires_at);
      `);
    },
  },
  {
    version: 18,
    name: 'attachment-upload-rows',
    up(db) {
      // Uploads now create metadata rows before any task exists,
      // so message_id is nullable, and the same content id may
      // be bound to several tasks (repeated bytes on multiple
      // turns). A surrogate row key replaces the id PK; a
      // partial unique index still prevents duplicate rows for
      // one (attachment, task) pair. All existing rows move.
      db.exec(`
        CREATE TABLE message_attachments_v2 (
          row_id INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL,
          message_id INTEGER REFERENCES messages(id),
          task_id TEXT REFERENCES tasks(id),
          filename TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          source TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        INSERT INTO message_attachments_v2
          (id, message_id, task_id, filename, mime_type, size_bytes, sha256, source, created_at)
          SELECT id, message_id, task_id, filename, mime_type, size_bytes, sha256, source, created_at
          FROM message_attachments;
        DROP TABLE message_attachments;
        ALTER TABLE message_attachments_v2 RENAME TO message_attachments;
        CREATE INDEX IF NOT EXISTS idx_message_attachments_message ON message_attachments(message_id);
        CREATE INDEX IF NOT EXISTS idx_message_attachments_task ON message_attachments(task_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_message_attachments_id_task
          ON message_attachments(id, task_id) WHERE task_id IS NOT NULL;
      `);
    },
  },
  {
    version: 19,
    name: 'bridge-submit-lookups',
    up(db) {
      // Exact submit lookups filter on json_extract(payload_json)
      // plus op; expression indexes turn SCAN + temp B-tree
      // ORDER BY into indexed searches on populated journals.
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_bridge_commands_submit_task
          ON bridge_commands(op, json_extract(payload_json, '$.taskId'), created_at DESC)
          WHERE op = 'submit';
        CREATE INDEX IF NOT EXISTS idx_bridge_commands_submit_session
          ON bridge_commands(op, json_extract(payload_json, '$.sessionId'), created_at DESC)
          WHERE op = 'submit';
      `);
    },
  },
];

export interface MigrationResult {
  readonly applied: number[];
  readonly latestVersion: number;
}

/** Apply all pending migrations. Idempotent; safe on every startup. */
export function runMigrations(db: Database.Database, fts5: boolean): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as {
    version: number;
  }[];
  const applied = new Set(appliedRows.map((row) => row.version));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.transaction(() => {
      migration.up(db, { fts5 });
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    })();
    newlyApplied.push(migration.version);
  }

  const latest = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
    v: number | null;
  };
  return { applied: newlyApplied, latestVersion: latest.v ?? 0 };
}
