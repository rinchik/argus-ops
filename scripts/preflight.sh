#!/bin/sh
# Deployment preflight (Phase 9.1/10.1 prep). Read-only:
# verifies the host prerequisites, pinned Pi version, env
# completeness, and that no production secret is staged.
# Never prints secret values. Synthetic-safe to run anytime.
#
# Usage: scripts/preflight.sh [--env-file .env] [--native]
# --native validates docker/native.env (09.1a2): required
# keys, absolute host paths, mount containment, TLS/SSH file
# presence and credential modes, loopback-or-VPN bind. It
# never prints values.
set -eu

ENV_FILE=.env
NATIVE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE=$2; shift 2 ;;
    --native) NATIVE=1; shift ;;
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

if [ "$NATIVE" != "1" ] && [ -f "$ENV_FILE" ]; then
  for key in ARGUS_API_TOKEN ARGUS_NATIVE_MODE ARGUS_FENCE_DIR ARGUS_PI_AGENT_DIR; do
    grep -q "^$key=" "$ENV_FILE" || fail "$key missing from $ENV_FILE"
  done
  grep -q "^ARGUS_NATIVE_MODE=true" "$ENV_FILE" || fail "native mode must be enabled for 2.0"
  grep -qE "^ARGUS_PI_AGENT_DIR=/Users/[^/]+/\.pi/agent$" "$ENV_FILE" \
    || fail "ARGUS_PI_AGENT_DIR must be the operator Pi agent directory"
  ok "env file $ENV_FILE has required native-mode keys"
else
  [ "$NATIVE" = "1" ] || ok "no $ENV_FILE present (synthetic mode only)"
fi

# No Discord token may survive into a native 2.0 deployment.
if [ -f "$ENV_FILE" ] && grep -q "^ARGUS_DISCORD_TOKEN=.\+" "$ENV_FILE"; then
  fail "ARGUS_DISCORD_TOKEN is set; native 2.0 mode must not use Discord"
fi

if [ "$NATIVE" = "1" ]; then
  [ -f "$ENV_FILE" ] || fail "native env file not found: $ENV_FILE"
  for key in ARGUS_API_TOKEN ARGUS_WEB_SESSION_SECRET ARGUS_AUTH_MODE \
    ARGUS_API_BIND ARGUS_PI_ALLOWED_MODELS ARGUS_PI_ALLOWED_ENDPOINTS \
    ARGUS_OLLAMA_ENDPOINT ARGUS_PI_HOST_PROFILE_DIR ARGUS_PI_HOST_SESSIONS_DIR \
    ARGUS_PI_HOST_MEMORY_DIR ARGUS_NATIVE_FENCE_DIR ARGUS_NATIVE_JOURNAL_DIR \
    ARGUS_NATIVE_MANIFEST ARGUS_NATIVE_CERTS_DIR ARGUS_WORKSPACE \
    ARGUS_SSH_TARGETS_FILE ARGUS_SSH_CREDENTIAL_DIR \
    ARGUS_WORKER_EXECUTION_CLIENT_FINGERPRINTS ARGUS_EGRESS_CONNECT_HOSTS; do
    grep -q "^$key=.\+" "$ENV_FILE" || fail "native key $key missing or empty in $ENV_FILE"
  done
  grep -q '^ARGUS_AUTH_MODE=v2' "$ENV_FILE" || fail 'native deployment requires ARGUS_AUTH_MODE=v2'
  # Session secret must be long and differ from the API token.
  SECRET_LEN=$(grep '^ARGUS_WEB_SESSION_SECRET=' "$ENV_FILE" | cut -d= -f2- | wc -c)
  [ "$SECRET_LEN" -ge 33 ] || fail 'ARGUS_WEB_SESSION_SECRET must be at least 32 characters'
  API_TOKEN=$(grep '^ARGUS_API_TOKEN=' "$ENV_FILE" | cut -d= -f2-)
  SESSION_SECRET=$(grep '^ARGUS_WEB_SESSION_SECRET=' "$ENV_FILE" | cut -d= -f2-)
  [ "$API_TOKEN" != "$SESSION_SECRET" ] || fail 'ARGUS_WEB_SESSION_SECRET must differ from ARGUS_API_TOKEN'
  unset API_TOKEN SESSION_SECRET
  getv() { grep "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }
  BIND=$(getv ARGUS_API_BIND)
  case "$BIND" in
    127.0.0.1 | ::1 | localhost) ok "API bind is loopback" ;;
    *)
      grep -q "^ARGUS_API_ALLOWED_HOSTS=.*$BIND" "$ENV_FILE" \
        || fail "non-loopback ARGUS_API_BIND requires an ARGUS_API_ALLOWED_HOSTS entry" ;;
  esac
  for key in ARGUS_PI_HOST_PROFILE_DIR ARGUS_PI_HOST_SESSIONS_DIR ARGUS_PI_HOST_MEMORY_DIR \
    ARGUS_NATIVE_FENCE_DIR ARGUS_NATIVE_JOURNAL_DIR ARGUS_NATIVE_MANIFEST \
    ARGUS_NATIVE_CERTS_DIR ARGUS_WORKSPACE ARGUS_SSH_TARGETS_FILE ARGUS_SSH_CREDENTIAL_DIR; do
    value=$(getv "$key")
    case "$value" in /*) ;; *) fail "$key must be an absolute host path" ;; esac
  done
  PROFILE=$(getv ARGUS_PI_HOST_PROFILE_DIR)
  SESSIONS=$(getv ARGUS_PI_HOST_SESSIONS_DIR)
  MEMORY=$(getv ARGUS_PI_HOST_MEMORY_DIR)
  case "$SESSIONS" in "$PROFILE"/*) ;; *) fail 'sessions dir must be inside the profile dir' ;; esac
  case "$MEMORY" in "$PROFILE"/*) ;; *) fail 'memory dir must be inside the profile dir' ;; esac
  FENCE=$(getv ARGUS_NATIVE_FENCE_DIR)
  JOURNAL=$(getv ARGUS_NATIVE_JOURNAL_DIR)
  CERTS=$(getv ARGUS_NATIVE_CERTS_DIR)
  WORKSPACE=$(getv ARGUS_WORKSPACE)
  SSHDIR=$(getv ARGUS_SSH_CREDENTIAL_DIR)
  for dir in "$PROFILE" "$SESSIONS" "$MEMORY" "$FENCE" "$JOURNAL" "$CERTS" "$WORKSPACE" "$SSHDIR"; do
    [ -d "$dir" ] || fail "native mount source missing: $dir"
    [ -L "$dir" ] && fail "native mount source must not be a symlink: $dir"
  done
  for file in "$(getv ARGUS_NATIVE_MANIFEST)" "$(getv ARGUS_SSH_TARGETS_FILE)" \
    "$CERTS/bridge/bridge.crt" "$CERTS/bridge/bridge.key" \
    "$CERTS/bridge/identities.json" \
    "$CERTS/relay-bridge/relay-bridge.crt" "$CERTS/relay-bridge/relay-bridge.key" \
    "$CERTS/relay-exec/relay-exec.crt" "$CERTS/relay-exec/relay-exec.key" \
    "$CERTS/worker/worker.crt" "$CERTS/worker/worker.key"; do
    [ -f "$file" ] || fail "native required file missing: $file"
    [ -L "$file" ] && fail "native required file must not be a symlink: $file"
  done
  # Private TLS keys must be owner-only (0400/0600).
  if command -v find >/dev/null; then
    find "$CERTS" -type f -name '*.key' 2>/dev/null \
      | while read -r keyfile; do
          mode=$(stat -f '%Lp' "$keyfile" 2>/dev/null || stat -c '%a' "$keyfile" 2>/dev/null || echo '?')
          case "$mode" in 400 | 600) ;; *) echo "preflight FAIL: TLS key mode $mode (expected 0400/0600): $keyfile" >&2; exit 1 ;; esac
        done || fail 'TLS key mode check failed'
  fi
  # SSH credential files inside the credential dir must be
  # mode 0400 (the worker enforces this again at runtime).
  if command -v find >/dev/null; then
    find "$SSHDIR" -type f -name '*.key' -o -type f -name 'id_*' 2>/dev/null \
      | while read -r cred; do
          mode=$(stat -f '%Lp' "$cred" 2>/dev/null || stat -c '%a' "$cred" 2>/dev/null || echo '?')
          case "$mode" in 400 | 600) ;; *) echo "preflight FAIL: SSH credential mode $mode (expected 0400): $cred" >&2; exit 1 ;; esac
        done || fail 'SSH credential mode check failed'
  fi
  ok "native env $ENV_FILE validated (paths, containment, TLS, SSH modes)"
fi

ok "preflight complete"
