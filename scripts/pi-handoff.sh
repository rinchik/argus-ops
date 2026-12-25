#!/bin/sh
# pi-handoff.sh — CLI handoff helper (task 04.8a).
#
# Uses only the shell, docker compose, and the owner's
# installed Pi. Workflow:
#   1. Verify clean browser release (API when
#      ARGUS_HANDOFF_API_BASE is set, else explicit confirmation).
#   2. Stop the worker (lifecycle barrier; never auto-started).
#   3. Acquire the cooperative CLI fence (atomic mkdir).
#   4. Run host Pi with structured argv; forward signals and
#      preserve the exit status. On uncertain closure the fence
#      is left held (uncertain) for explicit reconciliation.
#
# No API token in argv or the script. No eval. No aliasing.

set -eu

FENCE_DIR="${ARGUS_PI_FENCE_DIR:?ARGUS_PI_FENCE_DIR is required}"
COMPOSE_PROJECT="${COMPOSE_PROJECT_NAME:-argus-ops}"
PI_BIN="${PI_BIN:-pi}"
NONCE="$(date +%s)-$$"

die() { echo "pi-handoff: $*" >&2; exit 1; }

# 1. Clean-release verification.
if [ -n "${ARGUS_HANDOFF_API_BASE:-}" ]; then
  state="$(curl -fsS "$ARGUS_HANDOFF_API_BASE/v1/pi-profile" | sed -n 's/.*"state": *"\([^"]*\)".*/\1/p')"
  [ "$state" = "released" ] || die "profile state is '$state', not released"
else
  printf 'Confirm the browser has cleanly released the profile (y/N): '
  read -r answer
  case "$answer" in
    y|Y) ;;
    *) die "release not confirmed" ;;
  esac
fi

# 2. Lifecycle barrier.
docker compose -p "$COMPOSE_PROJECT" --profile bridge stop pi-worker \
  || die "failed to stop pi-worker"

# 3. Cooperative fence acquisition (atomic mkdir).
mkdir "$FENCE_DIR/lock" 2>/dev/null || die "fence already held or uncertain"
cat > "$FENCE_DIR/lock/owner.json" <<EOF
{"owner":"cli","nonce":"$NONCE","generation":1,"acquiredAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF

released=0
cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [ "$released" -eq 1 ]; then
    # Only release when the CLI exited cleanly (status 0) and
    # the trap did not interrupt us. Otherwise leave uncertain.
    if [ "$status" -eq 0 ]; then
      rm -rf "$FENCE_DIR/lock"
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'released=1; exit 130' INT
trap 'released=1; exit 143' TERM

# 4. Run host Pi with structured argv (no shell evaluation).
"$PI_BIN" --approve --agent-dir "${ARGUS_PI_AGENT_DIR:-$HOME/.pi/agent}" "$@"
status=$?
released=1
exit "$status"
