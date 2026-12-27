#!/bin/sh
# Rendered native Compose topology check (09.1a2). Uses dummy
# Mac paths and synthetic cert fixtures in a temp dir; never
# touches real profile/SSH data. Fails closed on any
# boundary violation.
#
# Usage: scripts/check-native-config.sh
set -eu

REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v docker >/dev/null || { echo 'docker required' >&2; exit 1; }
command -v openssl >/dev/null || { echo 'openssl required' >&2; exit 1; }

TMP=$(mktemp -d "${TMPDIR:-/tmp}/argus-native-config.XXXXXXXX")
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/profile/sessions" "$TMP/profile/memory" "$TMP/fence" \
  "$TMP/journal" "$TMP/workspace" "$TMP/ssh/keys" \
  "$TMP/certs/bridge" "$TMP/certs/relay-bridge" "$TMP/certs/relay-exec" \
  "$TMP/certs/worker" "$TMP/certs/bridge-ca" "$TMP/certs/worker-ca"

for d in bridge relay-bridge relay-exec worker; do
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
    -keyout "$TMP/certs/$d/$d.key" -out "$TMP/certs/$d/$d.crt" \
    -subj "/CN=$d" >/dev/null 2>&1
done
cp "$TMP/certs/bridge/bridge.crt" "$TMP/certs/bridge-ca/bridge.crt"
cp "$TMP/certs/worker/worker.crt" "$TMP/certs/worker-ca/worker.crt"
printf '[{"fingerprint":"00","role":"bridge-client"}]' > "$TMP/certs/bridge/identities.json"
printf 'synthetic-key' > "$TMP/ssh/keys/synthetic"
chmod 400 "$TMP/ssh/keys/synthetic"
printf '{"targets":[]}' > "$TMP/ssh/targets.json"
printf '{"agentDir":{"source":"/pi-profile","target":"/pi-profile","readOnly":true}}' \
  > "$TMP/manifest.json"

cat > "$TMP/native.env" <<EOF
ARGUS_API_TOKEN=dummy-token-for-render-check
ARGUS_WEB_SESSION_SECRET=dummy-secret-for-render-check-0123456789
ARGUS_AUTH_MODE=v2
ARGUS_API_BIND=127.0.0.1
ARGUS_API_ALLOWED_HOSTS=localhost,127.0.0.1
ARGUS_PI_PROVIDER=ollama
ARGUS_PI_ALLOWED_MODELS=fake-local/fake-1
ARGUS_PI_ALLOWED_ENDPOINTS=http://host.docker.internal:11434/v1
ARGUS_OLLAMA_ENDPOINT=http://host.docker.internal:11434/v1
ARGUS_OLLAMA_HOST=host.docker.internal
ARGUS_OLLAMA_PORT=11434
ARGUS_PI_HOST_PROFILE_DIR=$TMP/profile
ARGUS_PI_HOST_SESSIONS_DIR=$TMP/profile/sessions
ARGUS_PI_HOST_MEMORY_DIR=$TMP/profile/memory
ARGUS_PI_CONTAINER_PROFILE_DIR=/pi-profile
ARGUS_NATIVE_FENCE_DIR=$TMP/fence
ARGUS_NATIVE_JOURNAL_DIR=$TMP/journal
ARGUS_NATIVE_MANIFEST=$TMP/manifest.json
ARGUS_NATIVE_CERTS_DIR=$TMP/certs
ARGUS_WORKSPACE=$TMP/workspace
ARGUS_SSH_TARGETS_FILE=$TMP/ssh/targets.json
ARGUS_SSH_CREDENTIAL_DIR=$TMP/ssh
EOF

# Clean inherited app env, then render from the repo tree.
for var in $(compgen -e); do
  case "$var" in ARGUS_*|COMPOSE_*|HOST_WORKSPACE) unset "$var" ;; esac
done
export PATH HOME TMPDIR

RENDERED="$TMP/rendered.yaml"
cd "$REPO"
export ARGUS_NATIVE_ENV_FILE="$TMP/native.env"
docker compose --env-file "$TMP/native.env" -p argus-ops-native-check \
  -f compose.yaml -f compose.native.yaml --profile bridge config >"$RENDERED" \
  || { echo 'check-native-config: compose config failed' >&2; exit 1; }

fail() { echo "check-native-config FAIL: $1" >&2; exit 1; }
grep -Fq 'docker.sock' "$RENDERED" && fail 'docker socket mounted'
grep -Fq '0.0.0.0' "$RENDERED" && fail 'publishes on 0.0.0.0'
[ "$(grep -c 'published:' "$RENDERED")" -eq 1 ] || fail 'expected exactly one published port'
grep -Fq 'host_ip: 127.0.0.1' "$RENDERED" || fail 'API is not loopback-only'
grep -Fq 'ARGUS_NATIVE_MODE: "true"' "$RENDERED" || fail 'native mode not set'
grep -Fq 'ARGUS_AUTH_MODE: v2' "$RENDERED" || fail 'v2 auth not set'
# Control plane must receive no profile/session/workspace/SSH mount.
awk '/^  argus:/,/^  pi-egress:/' "$RENDERED" | grep -Fq "source: $TMP/profile" \
  && fail 'argus mounts the Pi profile'
awk '/^  argus:/,/^  pi-egress:/' "$RENDERED" | grep -Fq '/host-workspace' \
  && fail 'argus still mounts HOST_WORKSPACE'
awk '/^  argus:/,/^  pi-egress:/' "$RENDERED" | grep -Fq "source: $TMP/ssh" \
  && fail 'argus mounts SSH material'
# Worker: profile read-only, only sessions/memory writable.
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -A3 "$TMP/profile" | grep -Fq 'read_only: true' \
  || fail 'worker profile mount is not read-only'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Fq 'WORKER_SSH_TARGETS_FILE' \
  || fail 'worker has no SSH targets'
# Worker must not sit on the control-plane bridge network.
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -A6 '^    networks:' | grep -Fq 'bridge:' \
  && fail 'worker is on the control-plane network'
# Relay must not receive the API token.
awk '/^  pi-relay:/,/^  pi-worker:/' "$RENDERED" | grep -Fq 'ARGUS_API_TOKEN' \
  && fail 'relay receives the API token'

echo 'check-native-config: PASS'
