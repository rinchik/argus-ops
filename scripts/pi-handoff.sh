#!/bin/sh
# pi-handoff.sh — CLI handoff helper (task 04.8a).
#
# Uses only the shell and the owner's
# installed Pi. Workflow:
#   1. Use the durable clean-release journal written after Pi drains.
#   2. Acquire the cooperative CLI fence (atomic mkdir).
#   3. Run host Pi with structured argv; forward signals and
#      preserve the exit status. On uncertain closure the fence
#      is left held (uncertain) for explicit reconciliation.
#
# No API token in argv or the script. No eval. No aliasing.

set -eu

FENCE_DIR="${ARGUS_PI_FENCE_DIR:?ARGUS_PI_FENCE_DIR is required}"
PI_BIN="${PI_BIN:-pi}"
NONCE="$(date +%s)-$$"

die() { echo "pi-handoff: $*" >&2; exit 1; }

# Browser release acknowledges the closed Pi process before writing
# this state. Reuse that evidence; no second prompt or worker restart.
[ -f "$FENCE_DIR/journal.json" ] || die "no clean-release journal; release the profile in Argus first"
state=$(sed -n 's/.*"state": *"\([^"]*\)".*/\1/p' "$FENCE_DIR/journal.json")
[ "$state" = "released" ] || die "profile is $state; release it in Argus first"

# 2. Cooperative fence acquisition (atomic mkdir) plus a
# matching durable journal entry (04.9e7b): the worker
# refuses to run unless fence and journal agree.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s' "$1" | sha256sum | cut -d' ' -f1
  else
    printf '%s' "$1" | shasum -a 256 | cut -d' ' -f1
  fi
}
write_journal() {
  # $1 = state (cli|released); epoch bumps only on acquire.
  prev_epoch=0
  if [ -f "$FENCE_DIR/journal.json" ]; then
    prev_epoch=$(sed -n 's/.*"epoch": *\([0-9]*\).*/\1/p' "$FENCE_DIR/journal.json" | head -1)
    [ -n "$prev_epoch" ] || prev_epoch=0
  fi
  if [ "$1" = "cli" ]; then
    epoch=$((prev_epoch + 1))
    nonce_hash=$(sha256_of "$NONCE")
  else
    epoch=$prev_epoch
    nonce_hash=""
  fi
  tmp="$FENCE_DIR/journal.json.tmp.$$"
  printf '{"state":"%s","epoch":%s,"nonceHash":"%s","owner":"%s","updatedAt":"%s"}\n' \
    "$1" "$epoch" "$nonce_hash" "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp"
  mv "$tmp" "$FENCE_DIR/journal.json"
}
mkdir "$FENCE_DIR/lock" 2>/dev/null || die "fence already held or uncertain"
cat > "$FENCE_DIR/lock/owner.json" <<EOF
{"owner":"cli","nonce":"$NONCE","generation":1,"acquiredAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
write_journal cli

released=0
cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [ "$released" -eq 1 ]; then
    # Only release when the CLI exited cleanly (status 0) and
    # the trap did not interrupt us. Otherwise leave uncertain.
    if [ "$status" -eq 0 ]; then
      write_journal released
      rm -rf "$FENCE_DIR/lock"
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'released=1; exit 130' INT
trap 'released=1; exit 143' TERM

# 3. Run host Pi with structured argv (no shell evaluation).
"$PI_BIN" --approve --agent-dir "${ARGUS_PI_AGENT_DIR:-$HOME/.pi/agent}" "$@"
status=$?
released=1
exit "$status"
