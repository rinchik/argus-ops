#!/bin/sh
# Rollback rehearsal (08.4, executable in 09.1a4.4). Synthetic
# data only, inside a disposable node container: seed a
# migrated database + media + profile, take a two-domain
# backup, simulate an upgrade by mutating all three domains,
# restore, and assert the pre-upgrade state returns exactly
# (rows, media hashes, profile contents; stale files gone).
# The live repo and real data are never mounted.
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v docker >/dev/null || { echo 'docker required' >&2; exit 1; }

STAGE=$(mktemp -d "${TMPDIR:-/tmp}/argus-rollback-rehearsal.XXXXXXXX")
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/scripts"
for script in backup.sh restore.sh; do
  case "$script" in .env*|*.key|*.pem) echo "refusing to stage $script" >&2; exit 1 ;; esac
  cp -p "$REPO/scripts/$script" "$STAGE/scripts/$script"
done
[ -f "$STAGE/scripts/backup.sh" ] && [ -f "$STAGE/scripts/restore.sh" ] \
  || { echo 'staged scripts missing' >&2; exit 1; }

docker run --rm -v "$STAGE:/staged:ro" -w /tmp/rollback-rehearsal node:24-bookworm-slim sh -eu -c '
  cp -R /staged/scripts /tmp/scripts
  npm init -y >/dev/null 2>&1
  npm install better-sqlite3@12.2.0 >/dev/null 2>&1
  node -e "
    const D = require(\"better-sqlite3\");
    const fs = require(\"fs\");
    fs.mkdirSync(\"/tmp/data/media\", { recursive: true });
    fs.mkdirSync(\"/tmp/profile/sessions\", { recursive: true });
    const db = new D(\"/tmp/data/argus.db\");
    db.exec(\"CREATE TABLE tasks (id TEXT PRIMARY KEY, prompt TEXT, status TEXT);\");
    db.prepare(\"INSERT INTO tasks VALUES (?,?,?)\").run(\"task-1\", \"pre-upgrade\", \"completed\");
    db.close();
    fs.writeFileSync(\"/tmp/data/media/original.bin\", \"original-media\");
    fs.writeFileSync(\"/tmp/profile/sessions/seed.jsonl\", \"pre-upgrade-session\");
  "
  ARGUS_SERVICES_STOPPED=1 /tmp/scripts/backup.sh /tmp/data /tmp/backup /tmp/profile
  # Simulated upgrade: new rows, replaced media, stale files.
  node -e "
    const D = require(\"better-sqlite3\");
    const fs = require(\"fs\");
    const db = new D(\"/tmp/data/argus.db\");
    db.prepare(\"INSERT INTO tasks VALUES (?,?,?)\").run(\"task-upgrade\", \"post-upgrade\", \"completed\");
    db.close();
    fs.writeFileSync(\"/tmp/data/media/original.bin\", \"mutated-media\");
    fs.writeFileSync(\"/tmp/data/media/stale-upgrade.bin\", \"stale\");
    fs.writeFileSync(\"/tmp/profile/sessions/seed.jsonl\", \"mutated-session\");
    fs.writeFileSync(\"/tmp/profile/sessions/stale.jsonl\", \"stale\");
  "
  ARGUS_SERVICES_STOPPED=1 /tmp/scripts/restore.sh /tmp/backup /tmp/data /tmp/profile
  node -e "
    const D = require(\"better-sqlite3\");
    const fs = require(\"fs\");
    const db = new D(\"/tmp/data/argus.db\", { readonly: true });
    const rows = db.prepare(\"SELECT id FROM tasks ORDER BY id\").all().map((r) => r.id);
    if (JSON.stringify(rows) !== JSON.stringify([\"task-1\"])) throw new Error(\"rollback rows mismatch: \" + rows);
    if (fs.readFileSync(\"/tmp/data/media/original.bin\", \"utf8\") !== \"original-media\") throw new Error(\"media not rolled back\");
    if (fs.existsSync(\"/tmp/data/media/stale-upgrade.bin\")) throw new Error(\"stale media survived rollback\");
    if (fs.readFileSync(\"/tmp/profile/sessions/seed.jsonl\", \"utf8\") !== \"pre-upgrade-session\") throw new Error(\"profile not rolled back\");
    if (fs.existsSync(\"/tmp/profile/sessions/stale.jsonl\")) throw new Error(\"stale profile file survived rollback\");
    console.log(\"rollback rehearsal: PASS\");
  "
'
