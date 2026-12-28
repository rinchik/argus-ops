#!/bin/sh
# Argus backup (Phase 10.1 prep). Consistent SQLite snapshot
# via the online backup API (safe with WAL active), plus a
# SHA-256 manifest of media files and a sanitized config
# key list. Synthetic or production data: the operator
# chooses the destination; nothing is printed except counts.
#
# Usage: scripts/backup.sh <data-dir> <backup-dir> [profile-dir]
#   data-dir   contains argus.db and media/
#   backup-dir created; must not exist yet
#   profile-dir (optional, 09.1a4.4) shared Pi profile domain:
#     copied with a SHA-256 manifest. Requires
#     ARGUS_SERVICES_STOPPED=1 (CLI, worker and control plane
#     stopped) so the snapshot cannot race a live writer.
set -eu

DATA_DIR=${1:?usage: backup.sh <data-dir> <backup-dir> [profile-dir]}
BACKUP_DIR=${2:?usage: backup.sh <data-dir> <backup-dir> [profile-dir]}
PROFILE_DIR=${3:-}
[ -f "$DATA_DIR/argus.db" ] || { echo "no database at $DATA_DIR/argus.db" >&2; exit 1; }
[ ! -e "$BACKUP_DIR" ] || { echo "backup dir already exists: $BACKUP_DIR" >&2; exit 1; }
if [ -n "$PROFILE_DIR" ]; then
  [ "${ARGUS_SERVICES_STOPPED:-0}" = "1" ] \
    || { echo 'profile backup requires ARGUS_SERVICES_STOPPED=1 (CLI/worker/control-plane stopped)' >&2; exit 1; }
  [ -d "$PROFILE_DIR" ] || { echo "no profile dir at $PROFILE_DIR" >&2; exit 1; }
fi
mkdir -p "$BACKUP_DIR/media"

# Consistent snapshot through better-sqlite3's backup API
# (WAL-safe; a plain cp of argus.db can miss WAL pages).
node -e "
const Database = require('better-sqlite3');
const db = new Database(process.argv[1], { readonly: true });
db.backup(process.argv[2]).then(() => { db.close(); }).catch((e) => { console.error(e.message); process.exit(1); });
" "$DATA_DIR/argus.db" "$BACKUP_DIR/argus.db"

# Media manifest: relative path + sha256, so restore can
# prove media integrity without printing file contents.
if [ -d "$DATA_DIR/media" ]; then
  (cd "$DATA_DIR/media" && find . -type f | sort | while read -r f; do
    sha256=$(sha256sum "$f" | cut -d' ' -f1)
    printf '%s  %s\n' "$sha256" "$f"
  done) > "$BACKUP_DIR/media-manifest.txt"
else
  : > "$BACKUP_DIR/media-manifest.txt"
fi
if [ -d "$DATA_DIR/media" ]; then
  cp -R "$DATA_DIR/media/." "$BACKUP_DIR/media/"
fi

# Config snapshot: key names only (never values/secrets).
if [ -f "$DATA_DIR/config.env" ]; then
  cut -d= -f1 "$DATA_DIR/config.env" | sort > "$BACKUP_DIR/config-keys.txt"
else
  : > "$BACKUP_DIR/config-keys.txt"
fi

# Profile domain (09.1a4.4): hash-manifested copy so restore
# can prove integrity and remove stale files.
if [ -n "$PROFILE_DIR" ]; then
  mkdir -p "$BACKUP_DIR/profile"
  (cd "$PROFILE_DIR" && find . -type f ! -name '*.sqlite-wal' ! -name '*.sqlite-shm' ! -name '*-wal' ! -name '*-shm' | sort | while read -r f; do
    sha256=$(sha256sum "$f" | cut -d' ' -f1)
    printf '%s  %s\n' "$sha256" "$f"
  done) > "$BACKUP_DIR/profile-manifest.txt"
  (cd "$PROFILE_DIR" && find . -type f ! -name '*.sqlite-wal' ! -name '*.sqlite-shm' ! -name '*-wal' ! -name '*-shm' -exec cp --parents {} "$BACKUP_DIR/profile/" \;)
  chmod 700 "$BACKUP_DIR/profile" 2>/dev/null || true
fi

printf '%s\n' "$(date -u +%FT%TZ)" > "$BACKUP_DIR/backup-meta.txt"
printf 'backup written: %s (%s tables)\n' "$BACKUP_DIR" \
  "$(node -e "const D=require('better-sqlite3');const db=new D('$BACKUP_DIR/argus.db',{readonly:true});console.log(db.prepare(\"SELECT COUNT(*) n FROM sqlite_master WHERE type='table'\").get().n)")"
