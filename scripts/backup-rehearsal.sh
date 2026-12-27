#!/bin/sh
# Backup/restore rehearsal (Phase 10.1 prep). Runs entirely
# inside a disposable node container with synthetic data:
# seeds a migrated database + media, backs up, wipes the
# data directory, restores, and asserts exact recovery.
# Never touches host data or the real profile.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
docker run --rm -v "$REPO:/src:ro" -w /tmp/backup-rehearsal node:24-bookworm-slim sh -eu -c '
  cp -R /src/scripts /tmp/scripts
  npm init -y >/dev/null 2>&1
  npm install better-sqlite3@12.2.0 >/dev/null 2>&1
  node -e "
    const D = require(\"better-sqlite3\");
    const fs = require(\"fs\");
    fs.mkdirSync(\"/tmp/data/media\", { recursive: true });
    const db = new D(\"/tmp/data/argus.db\");
    db.exec(\"CREATE TABLE tasks (id TEXT PRIMARY KEY, prompt TEXT, status TEXT);\");
    db.prepare(\"INSERT INTO tasks VALUES (?,?,?)\").run(\"task-1\", \"synthetic prompt\", \"completed\");
    db.close();
    fs.writeFileSync(\"/tmp/data/media/synthetic.bin\", \"synthetic-media-content\");
  "
  /tmp/scripts/backup.sh /tmp/data /tmp/backup
  rm -rf /tmp/data
  /tmp/scripts/restore.sh /tmp/backup /tmp/data
  node -e "
    const D = require(\"better-sqlite3\");
    const fs = require(\"fs\");
    const db = new D(\"/tmp/data/argus.db\", { readonly: true });
    const row = db.prepare(\"SELECT * FROM tasks WHERE id = ?\").get(\"task-1\");
    if (!row || row.status !== \"completed\") throw new Error(\"task not restored\");
    if (fs.readFileSync(\"/tmp/data/media/synthetic.bin\", \"utf8\") !== \"synthetic-media-content\") throw new Error(\"media not restored\");
    console.log(\"backup/restore rehearsal: PASS\");
  "
'
