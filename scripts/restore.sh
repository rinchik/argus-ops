#!/bin/sh
# Argus restore (Phase 10.1 prep). Verifies the backup
# manifest (media hashes + SQLite integrity) BEFORE
# touching the target, then replaces the data directory
# contents. Run only while the argus service is stopped.
#
# Usage: scripts/restore.sh <backup-dir> <data-dir> [profile-dir]
#   profile-dir (optional, 09.1a4.4) replaces the profile domain
#   from the backup manifest, removing stale files absent from
#   the manifest. Requires ARGUS_SERVICES_STOPPED=1. Media is
#   likewise replaced, not merged: stale media files are removed.
set -eu

BACKUP_DIR=${1:?usage: restore.sh <backup-dir> <data-dir> [profile-dir]}
DATA_DIR=${2:?usage: restore.sh <backup-dir> <data-dir> [profile-dir]}
PROFILE_DIR=${3:-}
[ -f "$BACKUP_DIR/argus.db" ] || { echo "no backup database" >&2; exit 1; }
[ -f "$BACKUP_DIR/media-manifest.txt" ] || { echo "no media manifest" >&2; exit 1; }
if [ -n "$PROFILE_DIR" ]; then
  [ "${ARGUS_SERVICES_STOPPED:-0}" = "1" ] \
    || { echo 'profile restore requires ARGUS_SERVICES_STOPPED=1 (CLI/worker/control-plane stopped)' >&2; exit 1; }
  [ -f "$BACKUP_DIR/profile-manifest.txt" ] || { echo "no profile manifest" >&2; exit 1; }
  (cd "$BACKUP_DIR/profile" && sha256sum -c "$BACKUP_DIR/profile-manifest.txt" >/dev/null) \
    || { echo 'restore aborted: profile manifest verification failed' >&2; exit 1; }
fi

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
  # Replace, not merge: drop destination media absent from
  # the backup manifest before copying (09.1a4.4).
  if [ -s "$BACKUP_DIR/media-manifest.txt" ]; then
    (cd "$DATA_DIR/media" && find . -type f | sort | while read -r f; do
      grep -Fq "  $f" "$BACKUP_DIR/media-manifest.txt" || rm -f "$f"
    done) || true
  fi
  cp -R "$BACKUP_DIR/media/." "$DATA_DIR/media/"
fi
if [ -n "$PROFILE_DIR" ]; then
  mkdir -p "$PROFILE_DIR"
  if [ -s "$BACKUP_DIR/profile-manifest.txt" ]; then
    (cd "$PROFILE_DIR" && find . -type f | sort | while read -r f; do
      grep -Fq "  $f" "$BACKUP_DIR/profile-manifest.txt" || rm -f "$f"
    done) || true
  fi
  (cd "$BACKUP_DIR/profile" && find . -type f -exec cp --parents {} "$PROFILE_DIR/" \;)
  echo "restored profile: $BACKUP_DIR/profile -> $PROFILE_DIR"
fi
echo "restored: $BACKUP_DIR -> $DATA_DIR"
