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
fp() {
  openssl x509 -in "$TMP/certs/$1/$1.crt" -noout -fingerprint -sha256 \
    | cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]'
}
cat > "$TMP/certs/bridge/identities.json" <<EOF
[{"fingerprint":"$(fp relay-bridge)","role":"bridge-client","label":"synthetic-relay","workerId":"worker-1","epoch":1}]
EOF
printf 'synthetic-key' > "$TMP/ssh/keys/synthetic"
chmod 400 "$TMP/ssh/keys/synthetic"
printf '{"targets":[]}' > "$TMP/ssh/targets.json"
printf '{"agentDir":{"source":"/pi-profile","target":"/pi-profile","readOnly":true}}' \
  > "$TMP/manifest.json"

cat > "$TMP/native.env" <<EOF
ARGUS_API_TOKEN=dummy-token-for-render-check
PIHOLE_APP_PASSWORD=synthetic-worker-only
ARGUS_WEB_SESSION_SECRET=dummy-secret-for-render-check-0123456789
ARGUS_AUTH_MODE=v2
ARGUS_API_BIND=192.0.2.1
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
ARGUS_WORKER_EXECUTION_CLIENT_FINGERPRINTS=$(fp relay-exec)
ARGUS_MEMORY_FILE=/pi-profile/memory/memory.json
ARGUS_PI_CONTAINER_CWD=/workspace
ARGUS_PI_ALLOWED_CWDS=/workspace,/pi-profile
ARGUS_WORKSPACE_CONTAINER=/workspace
ARGUS_EGRESS_CONNECT_HOSTS=host.docker.internal:11434
ARGUS_EGRESS_SSH_HOSTS=sshd-fixture.internal:2222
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
docker compose --env-file "$TMP/native.env" -p argus-ops-native-check \
  -f compose.yaml -f compose.native.yaml --profile bridge config >"$RENDERED" \
  || { echo 'check-native-config: compose config failed' >&2; exit 1; }

fail() { echo "check-native-config FAIL: $1" >&2; exit 1; }
# Rendered services are alphabetical; extract one service
# block instead of ranging to a later service name.
worker_block() { awk '/^  pi-worker:/{inw=1; next} inw && /^  [a-z]/{inw=0} inw' "$1"; }
egress_block() { awk '/^  pi-egress:/{ine=1; next} ine && /^  [a-z]/{ine=0} ine' "$1"; }
grep -Fq 'name: argus-ops-native' "$REPO/compose.native.yaml" \
  && fail 'native overlay renames the project (history volumes would split)'
grep -Fq 'docker.sock' "$RENDERED" && fail 'docker socket mounted'
grep -Fq '0.0.0.0' "$RENDERED" && fail 'publishes on 0.0.0.0'
[ "$(grep -c 'published:' "$RENDERED")" -eq 1 ] || fail 'expected exactly one published port'
grep -Fq 'host_ip: 127.0.0.1' "$RENDERED" || fail 'API is not loopback-only'
grep -Fq 'ARGUS_NATIVE_MODE: "true"' "$RENDERED" || fail 'native mode not set'
api_block() { awk '/^  argus:/{api=1; next} api && /^  [a-z]/{api=0} api' "$1"; }
api_block "$RENDERED" | grep -Fq 'ARGUS_AUTH_MODE: legacy' || fail 'local auth mode changed'
api_block "$RENDERED" | grep -Eq 'PIHOLE_|ARGUS_API_TOKEN|ARGUS_WEB_SESSION_SECRET' \
  && fail 'worker or legacy credentials reached the API'
worker_block "$RENDERED" | grep -Fq 'PIHOLE_APP_PASSWORD: synthetic-worker-only' \
  || fail 'worker is missing its Pi-hole credential'
api_block "$RENDERED" | grep -Fq 'frontend:' || fail 'native API missing frontend'
api_block "$RENDERED" | grep -Fq 'publish:' && fail 'native API inherited base publish network'
# Identity separation: each service mounts only its own
# cert subdir, never the whole certs directory.
awk '/^  argus:/,/^  pi-relay:/' "$RENDERED" | grep -Fq "source: $TMP/certs$" \
  && fail 'argus mounts the whole certs directory'
awk '/^  argus:/,/^  pi-relay:/' "$RENDERED" | grep -Fq "source: $TMP/certs/bridge" \
  || fail 'argus does not mount only its bridge identity'
awk '/^  pi-relay:/,/^  pi-worker:/' "$RENDERED" | grep -Fq "source: $TMP/certs$" \
  && fail 'relay mounts the whole certs directory'
awk '/^  pi-relay:/,/^  pi-worker:/' "$RENDERED" | grep -Eq "^[[:space:]]*target: /run/certs/worker$" \
  && fail 'relay mounts the worker identity'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Fq "source: $TMP/certs$" \
  && fail 'worker mounts the whole certs directory'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Eq "^[[:space:]]*target: /run/certs/relay-exec$" \
  && fail 'worker mounts the relay execution identity'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Fq 'WORKER_EXECUTION_CLIENT_FINGERPRINTS' \
  || fail 'worker has no relay execution client fingerprint allowlist'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Fq 'ARGUS_MEMORY_FILE' \
  || fail 'worker has no memory provider wiring'
worker_block "$RENDERED" | grep -Fq 'WORKER_PI_CWD' \
  || fail 'worker has no validated Pi cwd'
# Workspace mount target must match the validated Pi cwd
# (canonical host-path policy, 09.1a4).
worker_block "$RENDERED" | grep -Fq 'target: /workspace' \
  || fail 'worker workspace mount target is not the Pi cwd'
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
# 09.1a4: only the egress gateway joins the non-internal
# uplink; the worker stays on internal networks and reaches
# host endpoints solely through the gateway proxy. Rendered
# services are alphabetical, so extract a single service
# block instead of ranging to a later service name.
egress_block "$RENDERED" | grep -A4 '^    networks:' | grep -Fq 'uplink:' \
  || fail 'egress gateway is not on the uplink network'
worker_block "$RENDERED" | grep -Fq 'uplink:' \
  && fail 'worker is on the gateway-only uplink network'
awk '/^  uplink:/{inu=1; next} inu && /^  [a-z]/{inu=0} inu' "$RENDERED" | grep -Fq 'internal: true' \
  && fail 'uplink must be non-internal for host-gateway reachability'
worker_block "$RENDERED" | grep -Fq 'WORKER_SSH_PROXY' \
  || fail 'worker has no SSH proxy (gateway tunnel) wiring'
egress_block "$RENDERED" | grep -Fq 'EGRESS_ALLOWED_SSH_HOSTS' \
  || fail 'egress gateway has no SSH tunnel allowlist'
# SSH targets belong in the SSH list only: an authority in
# both lists makes the gateway reject CONNECT (409).
egress_block "$RENDERED" | grep -A1 'EGRESS_ALLOWED_CONNECT_HOSTS' | grep -Fq 'sshd-fixture.internal' \
  && fail 'SSH fixture leaked into the model CONNECT allowlist'
egress_block "$RENDERED" | grep -A1 'EGRESS_ALLOWED_SSH_HOSTS' | grep -Fq 'sshd-fixture.internal:2222' \
  || fail 'SSH fixture missing from the SSH tunnel allowlist'
# Worker must not sit on the control-plane bridge network.
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -A6 '^    networks:' | grep -Fq 'bridge:' \
  && fail 'worker is on the control-plane network'
# Relay must not receive the API token.
awk '/^  pi-relay:/,/^  pi-worker:/' "$RENDERED" | grep -Fq 'ARGUS_API_TOKEN' \
  && fail 'relay receives the API token'

# The optional final overlay adds only the authenticated HTTPS socket.
ARGUS_CADDY_LAN_IP=192.0.2.10 docker compose --env-file "$TMP/native.env" \
  -p argus-ops-native-check -f compose.yaml -f compose.native.yaml -f compose.caddy.yaml \
  --profile bridge config >"$RENDERED" || fail 'Caddy overlay did not render'
[ "$(grep -c 'published:' "$RENDERED")" -eq 2 ] || fail 'unexpected Caddy port count'
api_block "$RENDERED" | grep -Fq 'host_ip: 127.0.0.1' || fail 'local listener missing'
api_block "$RENDERED" | grep -A3 'host_ip: 192.0.2.10' | grep -Fq 'target: 8443' \
  || fail 'LAN must terminate on the TLS listener'
api_block "$RENDERED" | grep -Fq 'ARGUS_CADDY_MTLS: "true"' || fail 'mTLS disabled'
api_block "$RENDERED" | grep -A2 'target: /run/certs/caddy' | grep -Fq 'read_only: true' \
  || fail 'Caddy identity must be read only'
echo 'check-native-config: PASS'
