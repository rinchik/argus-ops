#!/bin/sh
# Deployment preflight (Phase 9.1/10.1 prep). Read-only:
# verifies the host prerequisites, pinned Pi version, env
# completeness, and that no production secret is staged.
# Never prints secret values. Synthetic-safe to run anytime.
#
# Usage: scripts/preflight.sh [--env-file .env]
set -eu

ENV_FILE=.env
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE=$2; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

fail() { echo "preflight FAIL: $1" >&2; exit 1; }
ok() { echo "preflight ok: $1"; }

command -v docker >/dev/null || fail "docker not found"
docker compose version >/dev/null 2>&1 || fail "docker compose plugin not found"
docker info >/dev/null 2>&1 || fail "docker daemon not reachable"
ok "docker compose available"

# Pinned container Pi (never the host CLI) must build.
docker build -q -t argus-worker-preflight:local --target worker -f Dockerfile . >/dev/null 2>&1 \
  || fail "worker image build failed"
PI_VERSION=$(docker run --rm --entrypoint pi argus-worker-preflight:local --version 2>/dev/null || true)
case "$PI_VERSION" in
  1.12.0*) ok "pinned container Pi is $PI_VERSION" ;;
  *) fail "pinned container Pi version mismatch: ${PI_VERSION:-unknown} (expected 1.12.0)" ;;
esac

if [ -f "$ENV_FILE" ]; then
  for key in ARGUS_API_TOKEN ARGUS_NATIVE_MODE ARGUS_FENCE_DIR ARGUS_PI_AGENT_DIR; do
    grep -q "^$key=" "$ENV_FILE" || fail "$key missing from $ENV_FILE"
  done
  grep -q "^ARGUS_NATIVE_MODE=true" "$ENV_FILE" || fail "native mode must be enabled for 2.0"
  grep -qE "^ARGUS_PI_AGENT_DIR=/Users/[^/]+/\.pi/agent$" "$ENV_FILE" \
    || fail "ARGUS_PI_AGENT_DIR must be the operator Pi agent directory"
  ok "env file $ENV_FILE has required native-mode keys"
else
  ok "no $ENV_FILE present (synthetic mode only)"
fi

# No Discord token may survive into a native 2.0 deployment.
if [ -f "$ENV_FILE" ] && grep -q "^ARGUS_DISCORD_TOKEN=.\+" "$ENV_FILE"; then
  fail "ARGUS_DISCORD_TOKEN is set; native 2.0 mode must not use Discord"
fi

ok "preflight complete"
