#!/bin/sh
# Argus backup (Phase 10.1 prep). Consistent SQLite snapshot
# via the online backup API (safe with WAL active), plus a
# SHA-256 manifest of media files and a sanitized config
# key list. Synthetic or production data: the operator
# chooses the destination; nothing is printed except counts.
#
# Usage: scripts/backup.sh <data-dir> <backup-dir>
#   data-dir   contains argus.db and media/
#   backup-dir created; must not exist yet
set -eu

DATA_DIR=${1:?usage: backup.sh <data-dir> <backup-dir>}
BACKUP_DIR=${2:?usage: backup.sh <data-dir> <backup-dir>}
[ -f "$DATA_DIR/argus.db" ] || { echo "no database at $DATA_DIR/argus.db" >&2; exit 1; }
[ ! -e "$BACKUP_DIR" ] || { echo "backup dir already exists: $BACKUP_DIR" >&2; exit 1; }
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

printf '%s\n' "$(date -u +%FT%TZ)" > "$BACKUP_DIR/backup-meta.txt"
printf 'backup written: %s (%s tables)\n' "$BACKUP_DIR" \
  "$(node -e "const D=require('better-sqlite3');const db=new D('$BACKUP_DIR/argus.db',{readonly:true});console.log(db.prepare(\"SELECT COUNT(*) n FROM sqlite_master WHERE type='table'\").get().n)")"
