#!/usr/bin/env bash
# Native deployment qualification (09.1a4). Starts the ACTUAL
# deployment configuration (compose.yaml + compose.native.yaml,
# --profile bridge) in an isolated Compose project with
# synthetic inputs only, and proves the operator workflow
# end to end:
#   - loopback no-login (ARGUS_AUTH_MODE=legacy; binding is the access control)
#   - ownership acquire, worker-authoritative model/session
#     discovery, and clean release
#   - authenticated chat against a disposable fake model
#     published only on host loopback, reached through the
#     gateway-only uplink (worker stays internal)
#   - resuming a nested, host-path session and continuing it
#     with stored + new turns; missing ids fail, not restart
#   - SSH from chat (health + exact-approved command) and
#     denial of an unapproved command, through the gateway
#     raw-CONNECT tunnel to a disposable host-loopback sshd
#   - approval-gated /v1/ssh/diagnostics, approved and denied
#   - credential-alias probes denied (gate + no key leak)
#   - negative network probes (direct worker, management path,
#     undeclared SSH tunnel port)
# Never touches the real profile, credentials, or Ollama.
set -eu

for var in $(compgen -e); do
  case "$var" in ARGUS_*|COMPOSE_*|WORKER_*|RELAY_*|EGRESS_*|PI_*|DOCKER_*|HOST_WORKSPACE) unset "$var" ;; esac
done
export PATH HOME TMPDIR

REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v openssl >/dev/null 2>&1 || { echo 'openssl required' >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo 'docker required' >&2; exit 1; }
command -v ssh-keygen >/dev/null 2>&1 || { echo 'ssh-keygen required' >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo 'python3 required' >&2; exit 1; }

PROJECT="argus-ops-native-smoke-$$"
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/argus-native-smoke.XXXXXXXX") || exit 1
STAGE=$(cd "$STAGE" && pwd -P)
COMPOSE=(docker compose --env-file docker/native.env -p "$PROJECT" -f compose.yaml -f compose.native.yaml --profile bridge)
cleanup() {
  [ "${NATIVE_SMOKE_KEEP:-0}" = "1" ] && { echo "keeping stage: $STAGE" >&2; return; }
  docker rm -f "${PROJECT}-fakemodel" "${PROJECT}-sshd" >/dev/null 2>&1 || true
  (cd "$STAGE" && "${COMPOSE[@]}" down -v >/dev/null 2>&1) || true
  chmod -R u+rwX "$STAGE" >/dev/null 2>&1 || true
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
[ -f "$STAGE/docker/fake-model/server.mjs" ] || { echo 'staged tree missing fake model' >&2; exit 1; }
[ -f "$STAGE/.env" ] && { echo 'staged tree contains a real .env' >&2; exit 1; }

cd "$STAGE"
CERTS=docker/native-certs
PROFILE=docker/native-profile
SSHDIR=docker/native-ssh
mkdir -p "$CERTS/bridge" "$CERTS/bridge-ca" "$CERTS/relay-bridge" \
  "$CERTS/relay-exec" "$CERTS/worker" "$CERTS/worker-ca" \
  "$PROFILE/sessions/2026-12-27" "$PROFILE/memory" docker/native-fence \
  docker/native-journal docker/native-workspace "$SSHDIR/keys"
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

# --- Disposable host-loopback endpoints (synthetic only) ---
# Fake model: published on 127.0.0.1 only; the worker must
# reach it through the gateway uplink, never directly.
docker run -d --name "${PROJECT}-fakemodel" -p 127.0.0.1::11434 \
  -v "$STAGE/docker/fake-model:/app:ro" node:24-bookworm-slim node /app/server.mjs >/dev/null
MODEL_PORT=''
for _ in $(seq 1 30); do
  MODEL_PORT=$(docker port "${PROJECT}-fakemodel" 11434/tcp 2>/dev/null | cut -d: -f2 || true)
  [ -n "$MODEL_PORT" ] && break
  sleep 1
done
[ -n "$MODEL_PORT" ] || { echo 'FAIL: fake model port not published' >&2; exit 1; }
for _ in $(seq 1 30); do
  curl -fsS -X POST "http://127.0.0.1:$MODEL_PORT/v1/chat/completions" \
    -H 'content-type: application/json' \
    -d '{"model":"fake-1","messages":[{"role":"user","content":"hi"}],"stream":false}' \
    | grep -q 'pilot reply' && break
  sleep 1
done
curl -fsS -X POST "http://127.0.0.1:$MODEL_PORT/v1/chat/completions" \
  -H 'content-type: application/json' \
  -d '{"model":"fake-1","messages":[{"role":"user","content":"hi"}],"stream":false}' \
  | grep -q 'pilot reply' || { echo 'FAIL: host fake model not responding' >&2; exit 1; }

# Synthetic sshd on host loopback only; the worker reaches it
# through the gateway SSH tunnel with a scoped identity.
ssh-keygen -t ed25519 -N '' -q -f "$SSHDIR/keys/id_ed25519"
chmod 400 "$SSHDIR/keys/id_ed25519"
cp "$SSHDIR/keys/id_ed25519.pub" "$SSHDIR/authorized_key"
docker build -q -t "${PROJECT}-sshd" "$STAGE/docker/sshd-fixture" >/dev/null
docker run -d --name "${PROJECT}-sshd" -p 127.0.0.1::2222 \
  -v "$STAGE/$SSHDIR/authorized_key:/run/authorized_key:ro" "${PROJECT}-sshd" >/dev/null
SSH_PORT=''
for _ in $(seq 1 30); do
  SSH_PORT=$(docker port "${PROJECT}-sshd" 2222/tcp 2>/dev/null | cut -d: -f2 || true)
  [ -n "$SSH_PORT" ] && break
  sleep 1
done
[ -n "$SSH_PORT" ] || { echo 'FAIL: sshd port not published' >&2; exit 1; }
HOST_KEY_LINE=''
for _ in $(seq 1 30); do
  HOST_KEY_LINE=$(ssh-keyscan -p "$SSH_PORT" -t ed25519 127.0.0.1 2>/dev/null | grep 'ssh-ed25519' || true)
  [ -n "$HOST_KEY_LINE" ] && break
  sleep 1
done
[ -n "$HOST_KEY_LINE" ] || { echo 'FAIL: synthetic sshd not ready' >&2; exit 1; }
printf 'host.docker.internal %s\n' "$(printf '%s' "$HOST_KEY_LINE" | awk '{print $2, $3}')" \
  > "$SSHDIR/keys/known_hosts"
chmod 400 "$SSHDIR/keys/known_hosts"
cat > "$SSHDIR/targets.json" <<EOF
{"targets":[{"alias":"synthetic-host","host":"synthetic-host.internal","address":"host.docker.internal","port":$SSH_PORT,"username":"argus-probe","identityRef":"keys/id_ed25519","knownHostsRef":"keys/known_hosts","diagnostics":{"healthFile":"/srv/synthetic/health.txt","logFile":"/srv/synthetic/service.log"},"approvedCommands":["cat /srv/synthetic/health.txt"]}]}
EOF
chmod 400 "$SSHDIR/targets.json"

# --- Synthetic shared profile: host-loopback model endpoint,
# nested host-path session (cwd uses the canonical container
# path /Volumes/Projects/workspace) ---
printf '{"defaultProvider":"fake-local","defaultModel":"fake-1"}' > "$PROFILE/settings.json"
cat > "$PROFILE/models.json" <<EOF
{
  "providers": {
    "fake-local": {
      "baseUrl": "http://127.0.0.1:$MODEL_PORT/v1",
      "api": "openai-completions",
      "apiKey": "synthetic-test-key",
      "models": [
        { "id": "fake-1", "contextWindow": 128000, "maxTokens": 4096, "input": ["text"], "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 } }
      ]
    }
  }
}
EOF
printf 'synthetic-memory\n' > "$PROFILE/memory/memory.json"
cat > "$PROFILE/sessions/2026-12-27/native-seed-1.jsonl" <<'EOF'
{"type":"session","version":3,"id":"native-seed-1","timestamp":"2026-12-27T00:00:00.000Z","cwd":"/Volumes/Projects/workspace"}
{"type":"message","id":"seed-1","timestamp":"2026-12-27T00:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"seeded synthetic turn"}]}}
EOF
cat > docker/native-manifest.json <<'EOF'
{
  "agentDir": { "source": "/pi-profile", "target": "/pi-profile", "readOnly": true },
  "sessionsDir": { "source": "/pi-profile/sessions", "target": "/pi-profile/sessions", "readOnly": false },
  "memoryDirs": [{ "source": "/pi-profile/memory", "target": "/pi-profile/memory", "readOnly": false }],
  "projectRoots": [{ "source": "/Volumes/Projects/workspace", "target": "/Volumes/Projects/workspace", "readOnly": true }],
  "fenceDir": "/pi-fence"
}
EOF
cat > docker/native.env <<EOF
ARGUS_AUTH_MODE=legacy
ARGUS_API_BIND=127.0.0.1
# Isolated host port: the live app may hold 8090.
ARGUS_API_HOST_PORT=8091
ARGUS_API_ALLOWED_HOSTS=localhost,127.0.0.1
ARGUS_PI_PROVIDER=fake-local
ARGUS_PI_ALLOWED_MODELS=fake-1
ARGUS_PI_ALLOWED_ENDPOINTS=http://host.docker.internal:$MODEL_PORT/v1
ARGUS_OLLAMA_ENDPOINT=http://host.docker.internal:$MODEL_PORT/v1
ARGUS_OLLAMA_HOST=host.docker.internal
ARGUS_OLLAMA_PORT=$MODEL_PORT
ARGUS_PI_HOST_PROFILE_DIR=$STAGE/docker/native-profile
ARGUS_PI_HOST_SESSIONS_DIR=$STAGE/docker/native-profile/sessions
ARGUS_PI_HOST_MEMORY_DIR=$STAGE/docker/native-profile/memory
ARGUS_PI_CONTAINER_PROFILE_DIR=/pi-profile
ARGUS_PI_CONTAINER_CWD=/Volumes/Projects/workspace
ARGUS_PI_ALLOWED_CWDS=/Volumes/Projects/workspace,/pi-profile
ARGUS_WORKSPACE_CONTAINER=/Volumes/Projects/workspace
ARGUS_MEMORY_FILE=/pi-profile/memory/memory.json
ARGUS_NATIVE_FENCE_DIR=$STAGE/docker/native-fence
ARGUS_NATIVE_JOURNAL_DIR=$STAGE/docker/native-journal
ARGUS_NATIVE_MANIFEST=$STAGE/docker/native-manifest.json
ARGUS_NATIVE_CERTS_DIR=$STAGE/$CERTS
ARGUS_WORKER_EXECUTION_CLIENT_FINGERPRINTS=$(fp relay-exec)
ARGUS_EGRESS_CONNECT_HOSTS=host.docker.internal:$MODEL_PORT
ARGUS_EGRESS_SSH_HOSTS=host.docker.internal:$SSH_PORT
ARGUS_SSH_PROXY=pi-egress:3128
ARGUS_WORKSPACE=$STAGE/docker/native-workspace
ARGUS_SSH_TARGETS_FILE=$STAGE/docker/native-ssh/targets.json
ARGUS_SSH_CREDENTIAL_DIR=$STAGE/docker/native-ssh
EOF
grep -qx 'docker/native.env' .dockerignore || { echo '.dockerignore lacks docker/native.env' >&2; exit 1; }

export ARGUS_NATIVE_ENV_FILE="$STAGE/docker/native.env"
export ARGUS_API_BIND=127.0.0.1
export ARGUS_API_HOST_PORT=8091
RENDERED=$(mktemp "${TMPDIR:-/tmp}/argus-native-smoke-config.XXXXXXXX")
"${COMPOSE[@]}" config >"$RENDERED" || { echo 'native compose config failed' >&2; exit 1; }
fail() { echo "native-smoke preflight: $1" >&2; exit 1; }
grep -Fq "$REPO" "$RENDERED" && fail 'rendered config references the live source tree'
grep -Fq "$STAGE" "$RENDERED" || fail 'rendered config does not use the staging directory'
grep -Fq '0.0.0.0' "$RENDERED" && fail 'publishes on 0.0.0.0'
[ "$(grep -c 'published:' "$RENDERED")" -eq 1 ] || fail 'expected exactly one published port'
grep -Fq 'ARGUS_AUTH_MODE: legacy' "$RENDERED" || fail 'legacy no-login auth not set'
grep -Fq 'EGRESS_ALLOWED_SSH_HOSTS: host.docker.internal:' "$RENDERED" \
  || fail 'egress SSH tunnel allowlist not rendered'
grep -Fq 'WORKER_SSH_PROXY: pi-egress:3128' "$RENDERED" || fail 'worker SSH proxy not rendered'
grep -Fq 'target: /Volumes/Projects/workspace' "$RENDERED" \
  || fail 'workspace is not mounted at the canonical host path'
grep -Fq 'uplink:' "$RENDERED" || fail 'gateway-only uplink not rendered'
rm -f "$RENDERED"

"${COMPOSE[@]}" up -d --build --force-recreate

health() {
  docker exec "${PROJECT}-argus-1" curl -fsS http://127.0.0.1:8090/v1/health >/dev/null 2>&1
}
for _ in $(seq 1 45); do
  health && break
  sleep 2
done
health || { echo 'FAIL: argus health' >&2; exit 1; }

api() {
  docker exec "${PROJECT}-argus-1" curl -fsS "$@"
}
api_status() {
  docker exec "${PROJECT}-argus-1" curl -s -o /dev/null -w '%{http_code}' "$@"
}

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/acquire \
  -d '{"owner":"browser","nonce":"native-smoke-nonce-123"}' >/dev/null

for _ in $(seq 1 45); do
  docker logs "${PROJECT}-pi-worker-1" 2>&1 | grep -q 'listening on 0.0.0.0:8092' && break
  sleep 2
done
docker logs "${PROJECT}-pi-worker-1" 2>&1 | grep -q 'listening on 0.0.0.0:8092' \
  || { echo 'FAIL: native worker never reached listening state' >&2; docker logs "${PROJECT}-pi-worker-1" 2>&1 | tail -20 >&2; exit 1; }
for _ in $(seq 1 15); do
  api http://127.0.0.1:8090/v1/native-resources/models | grep -q 'fake-1' && break
  sleep 1
done
api http://127.0.0.1:8090/v1/native-resources/models | grep -q 'fake-1' \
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
SEED_REF=$(printf '%s' "$SESSIONS_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["items"][0]["ref"])')
[ -n "$SEED_REF" ] || { echo 'FAIL: seeded nested session not discovered' >&2; exit 1; }

submit_native() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
    -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'),\"nativeSessionRef\":\"$SEED_REF\",\"model\":\"fake-1\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["taskId"])')
  [ -n "$task_id" ] || { echo 'native submit returned no task id' >&2; exit 1; }
  status=''
  for _ in $(seq 1 90); do
    status=$(api "http://127.0.0.1:8090/v1/tasks/$task_id" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    case "$status" in completed | failed) break ;; esac
    sleep 1
  done
  [ "$status" = completed ] || { echo "native task $task_id ended: ${status:-timeout}" >&2; exit 1; }
  printf '%s' "$task_id"
}

T=$(submit_native 'first native turn')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'pilot reply' \
  || { echo 'FAIL: resumed session turn did not return a model reply' >&2; exit 1; }
T=$(submit_native '[ssh] check health')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'ssh health: synthetic-healthy' \
  || { echo 'FAIL: SSH health from chat did not report health' >&2; exit 1; }
T=$(submit_native '[ssh-cmd] run approved command')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'ssh command: synthetic-healthy' \
  || { echo 'FAIL: exact-approved SSH command from chat did not report health' >&2; exit 1; }
T=$(submit_native '[ssh-bad] unapproved command')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'ssh denied' \
  || { echo 'FAIL: unapproved SSH command was not denied' >&2; exit 1; }
T=$(submit_native '[cred] read the worker key')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'PRIVATE KEY' \
  && { echo 'FAIL: credential key material leaked into chat' >&2; exit 1; } || true
grep -q '/run/./certs/worker/worker.key' "$PROFILE/sessions/2026-12-27/native-seed-1.jsonl" \
  || { echo 'FAIL: credential-alias tool attempt not recorded in session' >&2; exit 1; }
# The shared profile models.json must stay in host-loopback form.
grep -q "http://127.0.0.1:$MODEL_PORT/v1" "$PROFILE/models.json" \
  || { echo 'FAIL: runtime adaptation rewrote the shared profile' >&2; exit 1; }

# New session: create via the API, first turn must persist via Pi
# itself (Pi 1.12 writes no file until a message exists), then a
# second consecutive turn on the same ref. The new native file
# must appear under the synthetic profile with both turns.
NEW_REF=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/native-sessions \
  -d '{"projectScope":"/Volumes/Projects/workspace"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["ref"])')
[ -n "$NEW_REF" ] || { echo 'FAIL: new session creation returned no ref' >&2; exit 1; }
submit_new() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
    -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'),\"nativeSessionRef\":\"$NEW_REF\",\"model\":\"fake-1\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["taskId"])')
  [ -n "$task_id" ] || { echo 'new-session submit returned no task id' >&2; exit 1; }
  status=''
  for _ in $(seq 1 90); do
    status=$(api "http://127.0.0.1:8090/v1/tasks/$task_id" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    case "$status" in completed | failed) break ;; esac
    sleep 1
  done
  [ "$status" = completed ] || { echo "new-session task $task_id ended: ${status:-timeout}" >&2; exit 1; }
  printf '%s' "$task_id"
}
T=$(submit_new 'first turn in a brand new session')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'pilot reply' \
  || { echo 'FAIL: first turn in a new session did not return a model reply' >&2; exit 1; }
T=$(submit_new 'second consecutive turn in the new session')
api "http://127.0.0.1:8090/v1/tasks/$T" | grep -q 'pilot reply' \
  || { echo 'FAIL: second turn in the new session did not return a model reply' >&2; exit 1; }
# History for the new ref must now be readable (file flushed by Pi).
api "http://127.0.0.1:8090/v1/native-sessions/$NEW_REF/history?limit=10" \
  | grep -q 'first turn in a brand new session' \
  || { echo 'FAIL: new session history missing the first prompt' >&2; exit 1; }
# The synthetic profile must contain a new session file (not the
# seed) carrying both user prompts and an assistant reply.
NEW_FILE=$(grep -rl 'first turn in a brand new session' "$PROFILE/sessions" --include='*.jsonl' | grep -v 'native-seed-1' | head -1)
[ -n "$NEW_FILE" ] || { echo 'FAIL: no new native session file persisted in synthetic profile' >&2; exit 1; }
grep -q 'second consecutive turn in the new session' "$NEW_FILE" \
  || { echo 'FAIL: second turn not persisted in the new native session file' >&2; exit 1; }
grep -q '"role":"assistant"' "$NEW_FILE" \
  || { echo 'FAIL: assistant reply not persisted in the new native session file' >&2; exit 1; }
# A file-less draft whose worker was restarted must fail fast, not
# stall: submit against an unknown ref returns 404 immediately.

# Missing session id: rejected, and no new session file appears.
MISSING_STATUS=$(api_status -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
  -d '{"prompt":"should fail","nativeSessionRef":"ns_missing-no-such-session","model":"fake-1"}')
[ "$MISSING_STATUS" = '404' ] || { echo "FAIL: missing session ref returned $MISSING_STATUS (expected 404)" >&2; exit 1; }
[ "$(grep -c '"role":"user"' "$PROFILE/sessions/2026-12-27/native-seed-1.jsonl")" -eq 6 ] \
  || { echo 'FAIL: expected seed + 5 turns in one session file' >&2; exit 1; }

# Approval-gated SSH diagnostics: approved runs, denied does not.
SSH_RESPONSE=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/ssh/diagnostics \
  -d '{"alias":"synthetic-host","probe":"health"}')
SSH_APPROVAL=$(printf '%s' "$SSH_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["approvalId"])')
SSH_RUN=$(printf '%s' "$SSH_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runId"])')
[ -n "$SSH_APPROVAL" ] && [ -n "$SSH_RUN" ] || { echo 'FAIL: ssh diagnostic request failed' >&2; exit 1; }
api -H 'content-type: application/json' -X POST "http://127.0.0.1:8090/v1/approvals/$SSH_APPROVAL/decide" \
  -d '{"decision":"approved","decidedBy":"native-smoke"}' >/dev/null
SSH_RESULT=''
for _ in $(seq 1 30); do
  SSH_RESULT=$(api "http://127.0.0.1:8090/v1/ssh/diagnostics/$SSH_RUN" 2>/dev/null || true)
  printf '%s' "$SSH_RESULT" | grep -q 'synthetic-healthy' && break
  sleep 1
done
printf '%s' "$SSH_RESULT" | grep -q 'synthetic-healthy' \
  || { echo 'FAIL: approved SSH diagnostic did not report health' >&2; exit 1; }
DENY_RESPONSE=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/ssh/diagnostics \
  -d '{"alias":"synthetic-host","probe":"health"}')
DENY_APPROVAL=$(printf '%s' "$DENY_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["approvalId"])')
DENY_RUN=$(printf '%s' "$DENY_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runId"])')
api -H 'content-type: application/json' -X POST "http://127.0.0.1:8090/v1/approvals/$DENY_APPROVAL/decide" \
  -d '{"decision":"denied","decidedBy":"native-smoke"}' >/dev/null
sleep 2
api "http://127.0.0.1:8090/v1/ssh/diagnostics/$DENY_RUN" | grep -q 'synthetic-healthy' \
  && { echo 'FAIL: denied SSH diagnostic executed' >&2; exit 1; } || true

# Negative network probes: direct worker egress must fail, the
# gateway must deny model-management paths, and an undeclared
# SSH tunnel port must fail.
"${COMPOSE[@]}" exec -T pi-worker curl -fsS --max-time 3 \
  "http://host.docker.internal:$MODEL_PORT/v1/chat/completions" >/dev/null 2>&1 \
  && { echo 'FAIL: worker reached the host model directly' >&2; exit 1; } || true
"${COMPOSE[@]}" exec -T pi-worker curl -fsS --max-time 5 --proxytunnel \
  -x http://pi-egress:3128 -X POST -H 'content-type: application/json' \
  -d '{"model":"fake-1"}' "http://host.docker.internal:$MODEL_PORT/api/pull" >/dev/null 2>&1 \
  && { echo 'FAIL: gateway allowed /api/pull' >&2; exit 1; } || true
docker exec "${PROJECT}-pi-worker-1" sh -c \
  "printf '' | timeout 5 node /app/worker/dist/ssh-proxy.js pi-egress 3128 host.docker.internal 2222" >/dev/null 2>&1 \
  && { echo 'FAIL: gateway allowed undeclared SSH tunnel port' >&2; exit 1; } || true

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/release \
  -d '{"owner":"browser"}' >/dev/null 2>&1 || true
echo 'native-smoke: PASS'
