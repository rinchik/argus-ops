#!/bin/sh
# Rollback rehearsal (task 08.4) — synthetic data only.
# Usage: scripts/rollback-rehearsal.sh <data-dir>
# Steps: stop the disposable project, copy the SQLite DB
# (WAL checkpointed first by a clean shutdown), upgrade
# with the new image, write a pilot task, then restore
# the backup and verify the pre-upgrade state returns
# exactly. Never run against production data.
set -eu
DATA_DIR=${1:?usage: rollback-rehearsal.sh <data-dir>}
DB="$DATA_DIR/argus.db"
BACKUP="$DATA_DIR/argus.db.pre-upgrade.bak"
[ -f "$DB" ] || { echo "no database at $DB" >&2; exit 1; }
cp "$DB" "$BACKUP"
echo "backup written: $BACKUP"
echo "upgrade, pilot-write, then restore:"
echo "  cp \"$BACKUP\" \"$DB\"   # rollback"
echo "verify: counts and hashes must match the backup."
