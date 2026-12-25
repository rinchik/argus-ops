#!/bin/sh
# In-container isolation check, run by scripts/verify.sh before the
# requested command. Asserts the running test container only sees the
# staged synthetic source and fake env. POSIX sh only.
set -eu

fail() {
  echo "isolation check failed: $1" >&2
  exit 1
}

[ -f /app/compose.test.yaml ] || fail "staged compose.test.yaml not mounted at /app"
[ ! -e /app/.env ] || fail "real .env present in the source bind"
[ ! -e /host-workspace ] || fail "workspace mount present in the test service"
[ ! -e /var/run/docker.sock ] || fail "Docker socket mounted in the test container"
[ ! -e /root/.pi ] || fail "host Pi profile present in the test container"

if find /app -name '*.sqlite*' -o -name '*.db' -o -name '*.db-*' -o -name '*.pem' -o -name '*.key' | grep -q .; then
  fail "secret or data file found under /app"
fi
grep -q ' /app ' /proc/mounts || fail "/app is not a mounted staged source"

[ "${ARGUS_INTEGRATION_TESTS:-}" = "0" ] || fail "ARGUS_INTEGRATION_TESTS must be 0"
[ "${ARGUS_API_TOKEN:-}" = "test-fake-api-token-not-real" ] || fail "synthetic API token not loaded"
[ "${ARGUS_DISCORD_TOKEN:-}" = "test-fake-discord-token-not-real" ] || fail "synthetic Discord token not loaded"
[ "${NODE_ENV:-}" = "development" ] || fail "NODE_ENV must be development"

echo "isolation check passed"
