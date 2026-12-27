#!/bin/sh
# Argus restore (Phase 10.1 prep). Verifies the backup
# manifest (media hashes + SQLite integrity) BEFORE
# touching the target, then replaces the data directory
# contents. Run only while the argus service is stopped.
#
# Usage: scripts/restore.sh <backup-dir> <data-dir>
set -eu

BACKUP_DIR=${1:?usage: restore.sh <backup-dir> <data-dir>}
DATA_DIR=${2:?usage: restore.sh <backup-dir> <data-dir>}
[ -f "$BACKUP_DIR/argus.db" ] || { echo "no backup database" >&2; exit 1; }
[ -f "$BACKUP_DIR/media-manifest.txt" ] || { echo "no media manifest" >&2; exit 1; }

# Verify media hashes against the manifest first.
if [ -s "$BACKUP_DIR/media-manifest.txt" ]; then
  (cd "$BACKUP_DIR/media" && sha256sum -c "$BACKUP_DIR/media-manifest.txt" >/dev/null) \
    || { echo 'restore aborted: media manifest verification failed' >&2; exit 1; }
fi

# Verify the SQLite snapshot opens and passes integrity.
node -e "
const Database = require('better-sqlite3');
const db = new Database(process.argv[1], { readonly: true });
const row = db.prepare('PRAGMA integrity_check').get();
if (row.integrity_check !== 'ok') { console.error('integrity_check failed'); process.exit(1); }
db.close();
" "$BACKUP_DIR/argus.db" || { echo 'restore aborted: database integrity check failed' >&2; exit 1; }

mkdir -p "$DATA_DIR"
cp "$BACKUP_DIR/argus.db" "$DATA_DIR/argus.db"
rm -f "$DATA_DIR/argus.db-wal" "$DATA_DIR/argus.db-shm"
if [ -d "$BACKUP_DIR/media" ]; then
  mkdir -p "$DATA_DIR/media"
  cp -R "$BACKUP_DIR/media/." "$DATA_DIR/media/"
fi
echo "restored: $BACKUP_DIR -> $DATA_DIR"
