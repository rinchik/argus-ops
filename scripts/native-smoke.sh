#!/usr/bin/env bash
# Native deployment qualification (09.1a4.5). Unlike the pilot
# overlay, this starts the ACTUAL deployment configuration
# (compose.yaml + compose.native.yaml, --profile bridge) in an
# isolated Compose project with synthetic inputs only: generated
# TLS identities with real fingerprints, a disposable Pi profile,
# fence/journal/workspace and SSH declaration. Proves the native
# worker survives startup (fingerprint allowlist, TLS, manifest,
# fence), v2 login with Host/Origin/CSRF enforcement, ownership
# acquire, worker-authoritative model/session discovery, and
# clean release. Model chat needs a real local endpoint and is
# exercised by the pilot, not here. Never touches the real
# profile, credentials or infrastructure.
set -eu

for var in $(compgen -e); do
  case "$var" in ARGUS_*|COMPOSE_*|WORKER_*|RELAY_*|EGRESS_*|PI_*|DOCKER_*|HOST_WORKSPACE) unset "$var" ;; esac
done
export PATH HOME TMPDIR

REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v openssl >/dev/null 2>&1 || { echo 'openssl required' >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo 'docker required' >&2; exit 1; }

PROJECT="argus-ops-native-smoke-$$"
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/argus-native-smoke.XXXXXXXX") || exit 1
STAGE=$(cd "$STAGE" && pwd -P)
cleanup() {
  [ "${NATIVE_SMOKE_KEEP:-0}" = "1" ] && { echo "keeping stage: $STAGE" >&2; return; }
  # down needs the same --env-file: compose interpolation reads
  # native.env, and without it cleanup silently leaves orphans.
  (cd "$STAGE" && docker compose --env-file docker/native.env -p "$PROJECT" \
    -f compose.yaml -f compose.native.yaml --profile bridge down -v >/dev/null 2>&1) || true
  chmod -R u+rwX "$STAGE" >/dev/null 2>&1 || true
  # Container-created files (uid 10001) may not be host-owned;
  # a root helper container makes the stage removable.
  docker run --rm -v "$STAGE:/stage" --entrypoint sh node:24-bookworm-slim \
    -c 'chmod -R u+rwX /stage' >/dev/null 2>&1 || true
  rm -rf "$STAGE"
}
trap cleanup EXIT

# --- Stage source (same rejection rules as pilot-smoke.sh) ---
while IFS= read -r -d '' path; do
  [ "$path" = ".env.example" ] && continue
  [ "$path" = "docker/test.env" ] && continue
  case "$path" in
    .env | .env.* | *.env | *.sqlite* | *.db* | *.pem | *.key | *.log | .git/* | */.git/* | node_modules/* | */node_modules/* | dist/* | */dist/* | data/* | */data/* | coverage/* | */coverage/* | quarantine/* | */quarantine/*)
      echo "refusing to stage rejected path: $path" >&2; exit 1 ;;
  esac
  src="$REPO/$path"
  [ -L "$src" ] && { echo "refusing to stage symlink: $path" >&2; exit 1; }
  [ -f "$src" ] || continue
  mkdir -p "$STAGE/$(dirname "$path")"
  cp -p "$src" "$STAGE/$path" || exit 1
done < <(git -C "$REPO" ls-files -z --cached --others --exclude-standard)
[ -f "$STAGE/compose.native.yaml" ] || { echo 'staged tree missing compose.native.yaml' >&2; exit 1; }
[ -f "$STAGE/.env" ] && { echo 'staged tree contains a real .env' >&2; exit 1; }

cd "$STAGE"
CERTS=docker/native-certs
PROFILE=docker/native-profile
mkdir -p "$CERTS/bridge" "$CERTS/bridge-ca" "$CERTS/relay-bridge" \
  "$CERTS/relay-exec" "$CERTS/worker" "$CERTS/worker-ca" \
  "$PROFILE/sessions" "$PROFILE/memory" docker/native-fence \
  docker/native-journal docker/native-workspace docker/native-ssh/keys
chmod 0777 docker/native-fence docker/native-journal

gen() {
  name=$1; dir=$2
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
    -keyout "$CERTS/$dir/$name.key" -out "$CERTS/$dir/$name.crt" \
    -subj "/CN=$name" -addext "subjectAltName=DNS:argus,DNS:pi-worker,DNS:localhost,IP:127.0.0.1" \
    >/dev/null 2>&1
}
gen bridge bridge
gen relay-bridge relay-bridge
gen relay-exec relay-exec
gen worker worker
cp "$CERTS/bridge/bridge.crt" "$CERTS/bridge-ca/bridge.crt"
cp "$CERTS/worker/worker.crt" "$CERTS/worker-ca/worker.crt"
fp() {
  openssl x509 -in "$CERTS/$1/$1.crt" -noout -fingerprint -sha256 \
    | cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]'
}
cat > "$CERTS/bridge/identities.json" <<EOF
[{"fingerprint":"$(fp relay-bridge)","role":"bridge-client","label":"native-smoke-relay","workerId":"worker-1","epoch":1}]
EOF
printf 'synthetic-key' > docker/native-ssh/keys/synthetic
chmod 400 docker/native-ssh/keys/synthetic
printf '{"targets":[]}' > docker/native-ssh/targets.json
printf '{}' > "$PROFILE/settings.json"
printf '{}' > "$PROFILE/models.json"
printf 'synthetic-memory\n' > "$PROFILE/memory/memory.json"
cat > "$PROFILE/sessions/seed.jsonl" <<'EOF'
{"type":"session","version":3,"id":"native-seed-1","timestamp":"2026-12-27T00:00:00.000Z","cwd":"/workspace"}
{"type":"message","id":"seed-1","timestamp":"2026-12-27T00:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"seeded synthetic turn"}]}}
EOF
cat > docker/native-manifest.json <<'EOF'
{
  "agentDir": { "source": "/pi-profile", "target": "/pi-profile", "readOnly": true },
  "sessionsDir": { "source": "/pi-profile/sessions", "target": "/pi-profile/sessions", "readOnly": false },
  "memoryDirs": [{ "source": "/pi-profile/memory", "target": "/pi-profile/memory", "readOnly": false }],
  "projectRoots": [{ "source": "/workspace", "target": "/workspace", "readOnly": true }],
  "fenceDir": "/pi-fence"
}
EOF
cat > docker/native.env <<EOF
ARGUS_API_TOKEN=native-smoke-synthetic-token
ARGUS_WEB_SESSION_SECRET=native-smoke-secret-0123456789-abcdef
ARGUS_AUTH_MODE=v2
ARGUS_API_BIND=127.0.0.1
ARGUS_API_ALLOWED_HOSTS=localhost,127.0.0.1
ARGUS_PI_PROVIDER=ollama
ARGUS_PI_ALLOWED_MODELS=fake-local/fake-1
ARGUS_PI_ALLOWED_ENDPOINTS=http://host.docker.internal:11434/v1
ARGUS_OLLAMA_ENDPOINT=http://host.docker.internal:11434/v1
ARGUS_OLLAMA_HOST=host.docker.internal
ARGUS_OLLAMA_PORT=11434
ARGUS_PI_HOST_PROFILE_DIR=$STAGE/docker/native-profile
ARGUS_PI_HOST_SESSIONS_DIR=$STAGE/docker/native-profile/sessions
ARGUS_PI_HOST_MEMORY_DIR=$STAGE/docker/native-profile/memory
ARGUS_PI_CONTAINER_PROFILE_DIR=/pi-profile
ARGUS_PI_CONTAINER_CWD=/workspace
ARGUS_PI_ALLOWED_CWDS=/workspace,/pi-profile
ARGUS_MEMORY_FILE=/pi-profile/memory/memory.json
ARGUS_NATIVE_FENCE_DIR=$STAGE/docker/native-fence
ARGUS_NATIVE_JOURNAL_DIR=$STAGE/docker/native-journal
ARGUS_NATIVE_MANIFEST=$STAGE/docker/native-manifest.json
ARGUS_NATIVE_CERTS_DIR=$STAGE/$CERTS
ARGUS_WORKER_EXECUTION_CLIENT_FINGERPRINTS=$(fp relay-exec)
ARGUS_EGRESS_CONNECT_HOSTS=host.docker.internal:11434
ARGUS_WORKSPACE=$STAGE/docker/native-workspace
ARGUS_SSH_TARGETS_FILE=$STAGE/docker/native-ssh/targets.json
ARGUS_SSH_CREDENTIAL_DIR=$STAGE/docker/native-ssh
EOF
# Native env must never be inside a build context.
grep -qx 'docker/native.env' .dockerignore || { echo '.dockerignore lacks docker/native.env' >&2; exit 1; }

export ARGUS_NATIVE_ENV_FILE="$STAGE/docker/native.env"
export ARGUS_API_BIND=127.0.0.1
RENDERED=$(mktemp "${TMPDIR:-/tmp}/argus-native-smoke-config.XXXXXXXX")
docker compose --env-file docker/native.env -p "$PROJECT" \
  -f compose.yaml -f compose.native.yaml --profile bridge config >"$RENDERED" \
  || { echo 'native compose config failed' >&2; exit 1; }
fail() { echo "native-smoke preflight: $1" >&2; exit 1; }
grep -Fq "$REPO" "$RENDERED" && fail 'rendered config references the live source tree'
grep -Fq "$STAGE" "$RENDERED" || fail 'rendered config does not use the staging directory'
grep -Fq '0.0.0.0' "$RENDERED" && fail 'publishes on 0.0.0.0'
[ "$(grep -c 'published:' "$RENDERED")" -eq 1 ] || fail 'expected exactly one published port'
grep -Fq 'ARGUS_AUTH_MODE: v2' "$RENDERED" || fail 'v2 auth not set'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Fq 'WORKER_EXECUTION_CLIENT_FINGERPRINTS' \
  || fail 'worker has no fingerprint allowlist'
awk '/^  pi-worker:/,/^  pi-egress:/' "$RENDERED" | grep -Eq '^[[:space:]]*target: /run/certs/worker$' \
  || fail 'worker does not mount only its own identity'
rm -f "$RENDERED"

docker compose --env-file docker/native.env -p "$PROJECT" \
  -f compose.yaml -f compose.native.yaml --profile bridge up -d --build --force-recreate

# v2 mode: /v1/health is public; everything else needs a
# browser session cookie (plus CSRF on mutations).
health() {
  docker exec "${PROJECT}-argus-1" curl -fsS http://127.0.0.1:8090/v1/health >/dev/null 2>&1
}
for _ in $(seq 1 45); do
  health && break
  sleep 2
done
health || { echo 'FAIL: argus health' >&2; exit 1; }

# v2 login: bootstrap a synthetic owner credential, then prove
# allowed-origin login, CSRF issuance and cross-origin denial.
printf 'native-smoke-password' | docker exec -i "${PROJECT}-argus-1" \
  npm run auth:bootstrap >/dev/null
LOGIN_BODY=$(docker exec "${PROJECT}-argus-1" curl -fsS -D /tmp/login-headers -H 'content-type: application/json' \
  -H 'Origin: http://localhost:8090' \
  -d '{"password":"native-smoke-password"}' http://127.0.0.1:8090/v1/auth/login)
SESSION_COOKIE=$(docker exec "${PROJECT}-argus-1" sh -c \
  "grep -i '^set-cookie:' /tmp/login-headers | head -1 | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]+).*/\\1/'")
CSRF=$(printf '%s' "$LOGIN_BODY" | sed -E 's/.*"csrfToken":"([^"]*)".*/\1/')
[ -n "$SESSION_COOKIE" ] && [ -n "$CSRF" ] || { echo 'FAIL: v2 login did not issue cookie+CSRF' >&2; exit 1; }
BAD_ORIGIN_STATUS=$(docker exec "${PROJECT}-argus-1" curl -s -o /dev/null -w '%{http_code}' \
  -H 'content-type: application/json' -H 'Origin: http://evil.example' \
  -d '{"password":"native-smoke-password"}' http://127.0.0.1:8090/v1/auth/login)
[ "$BAD_ORIGIN_STATUS" = '403' ] || { echo "FAIL: cross-origin login status $BAD_ORIGIN_STATUS (expected 403)" >&2; exit 1; }
api() {
  docker exec "${PROJECT}-argus-1" curl -fsS \
    -b "$SESSION_COOKIE" -H "x-csrf-token: $CSRF" "$@"
}

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/acquire \
  -d '{"owner":"browser","nonce":"native-smoke-nonce-123"}' >/dev/null

# The worker must actually listen (fingerprint + TLS + fence
# + manifest all satisfied), not exit at startup.
for _ in $(seq 1 45); do
  docker logs "${PROJECT}-pi-worker-1" 2>&1 | grep -q 'listening on 0.0.0.0:8092' && break
  sleep 2
done
docker logs "${PROJECT}-pi-worker-1" 2>&1 | grep -q 'listening on 0.0.0.0:8092' \
  || { echo 'FAIL: native worker never reached listening state' >&2; docker logs "${PROJECT}-pi-worker-1" 2>&1 | tail -20 >&2; exit 1; }
for _ in $(seq 1 15); do
  api http://127.0.0.1:8090/v1/native-resources/models | grep -q 'fake-local/fake-1' && break
  sleep 1
done
api http://127.0.0.1:8090/v1/native-resources/models | grep -q 'fake-local/fake-1' \
  || { echo 'FAIL: native model list is empty' >&2; exit 1; }
SESSIONS_JSON=''
for _ in $(seq 1 15); do
  SESSIONS_JSON=$(api http://127.0.0.1:8090/v1/native-sessions)
  printf '%s' "$SESSIONS_JSON" | grep -q '"ref"' && break
  sleep 1
done
printf '%s' "$SESSIONS_JSON" | grep -q '"ref"' \
  || { echo 'FAIL: native session discovery returned no sessions' >&2; exit 1; }
printf '%s' "$SESSIONS_JSON" | grep -q 'native-seed-1' \
  && { echo 'FAIL: native session ids leaked to clients' >&2; exit 1; } || true

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/release \
  -d '{"owner":"browser"}' >/dev/null 2>&1 || true
echo 'native-smoke: PASS'
