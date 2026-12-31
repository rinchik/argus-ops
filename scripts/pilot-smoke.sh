#!/usr/bin/env bash
# Synthetic pilot qualification (task 04.9e1). Stages
# tracked + intended untracked source into a temp dir
# outside the repo (no .env, no secrets), generates
# per-service TLS identities + a synthetic Pi profile,
# asserts the rendered topology, brings up the pilot with
# a unique project name, and proves: ownership, a real
# chat reply, a genuine [tool] marker attempt that the
# gate denies (session evidence + worker-side negative
# file check), and clean teardown. Synthetic data only.
set -eu

# Self-contained: never inherit the operator's app/Compose
# environment (04.9e7a). Only PATH/HOME/TMPDIR pass through.
for var in $(compgen -e); do
  case "$var" in ARGUS_*|COMPOSE_*|WORKER_*|RELAY_*|EGRESS_*|PI_*|DOCKER_*|HOST_WORKSPACE) unset "$var" ;; esac
done
export PATH HOME TMPDIR

REPO=$(cd "$(dirname "$0")/.." && pwd)
command -v openssl >/dev/null 2>&1 || { echo 'openssl required for pilot certs' >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo 'docker required' >&2; exit 1; }

PROJECT="argus-ops-pilot-$$"
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/argus-ops-pilot.XXXXXXXX") || exit 1
STAGE=$(cd "$STAGE" && pwd -P)
cleanup() {
  (cd "$STAGE" && docker compose -p "$PROJECT" -f compose.yaml -f compose.pilot.yaml \
    --profile bridge down -v --remove-orphans >/dev/null 2>&1) || true
  # Fallback: if `down` raced a stopped container, remove the
  # project's networks only when they hold no containers.
  for net in "$(docker network ls -q --filter name="${PROJECT}_" 2>/dev/null)"; do
    [ "$(docker network inspect "$net" --format '{{len .Containers}}' 2>/dev/null || echo 1)" = "0" ] \
      && docker network rm "$net" >/dev/null 2>&1 || true
  done
  rm -rf "$STAGE"
}
trap cleanup EXIT

# Sweep networks leaked by a previously killed pilot run:
# only zero-container networks from the argus-ops-pilot-*
# project family, never production networks.
for net in $(docker network ls --format '{{.Name}}' --filter name='argus-ops-pilot-' 2>/dev/null); do
  [ "$(docker network inspect "$net" --format '{{len .Containers}}' 2>/dev/null || echo 1)" = "0" ] \
    && docker network rm "$net" >/dev/null 2>&1 || true
done

# --- Stage source (same rejection rules as lib-stage.sh) ---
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
[ -f "$STAGE/compose.pilot.yaml" ] || { echo 'staged tree missing compose.pilot.yaml' >&2; exit 1; }
[ -f "$STAGE/docker/fake-model/server.mjs" ] || { echo 'staged tree missing fake model' >&2; exit 1; }
# The pilot must never inherit the real deployment env.
[ -f "$STAGE/.env" ] && { echo 'staged tree contains a real .env' >&2; exit 1; }

cd "$STAGE"
CERTS=docker/certs
PROFILE=docker/pilot-profile
SSH=docker/pilot-ssh
rm -rf "$CERTS" "$PROFILE" "$SSH" docker/pilot-fence docker/pilot-journal docker/pilot-manifest
mkdir -p "$CERTS/bridge" "$CERTS/bridge-ca" "$CERTS/relay-bridge" \
  "$CERTS/relay-exec" "$CERTS/worker" "$CERTS/worker-ca" \
  "$PROFILE/sessions" "$PROFILE/memory" "$SSH/keys" docker/pilot-fence docker/pilot-journal docker/pilot-manifest
chmod 0777 docker/pilot-fence docker/pilot-journal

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
BRIDGE_FP=$(fp relay-bridge)
EXEC_FP=$(fp relay-exec)
cat > "$CERTS/bridge/identities.json" <<EOF
[{"fingerprint":"$BRIDGE_FP","role":"bridge-client","label":"pilot-relay","workerId":"worker-1","epoch":1}]
EOF
printf 'ARGUS_API_TOKEN=pilot-synthetic-token\nARGUS_BRIDGE_ENABLED=true\nARGUS_PI_ALLOWED_MODELS=fake-1\nARGUS_PI_ALLOWED_ENDPOINTS=http://fake-model:11434/v1\n' > docker/pilot.env
printf '# relay needs no secrets beyond its client keys (mounted).\n' > docker/pilot-relay.env
printf 'WORKER_EXECUTION_CLIENT_FINGERPRINTS=%s\n' "$EXEC_FP" > docker/pilot-worker.env

cat > docker/pilot-manifest/manifest.json <<'EOF'
{
  "agentDir": { "source": "/synthetic/pi-agent", "target": "/synthetic/pi-agent", "readOnly": true },
  "sessionsDir": { "source": "/synthetic/pi-agent/sessions", "target": "/synthetic/pi-agent/sessions", "readOnly": false },
  "memoryDirs": [],
  "projectRoots": [],
  "fenceDir": "/synthetic/argus-fence"
}
EOF

# Seed an existing synthetic Pi session and a memory
# fixture so discovery and two-turn continuation are
# exercised against real files (04.9e7c).
cat > "$PROFILE/sessions/seed.jsonl" <<'EOF'
{"type":"session","version":3,"id":"pilot-seed-1","timestamp":"2026-12-26T00:00:00.000Z"}
{"type":"message","id":"seed-msg-1","timestamp":"2026-12-26T00:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"seeded synthetic turn"}]}}
EOF
# Synthetic skill and memory extension (09.0c1): the
# extension writes to the shared profile memory store.
mkdir -p "$PROFILE/skills/homelab" "$PROFILE/extensions" "$PROFILE/memory"
ssh-keygen -t ed25519 -N '' -q -f "$SSH/keys/synthetic" || { echo 'FAIL: keygen' >&2; exit 1; }
chmod 400 "$SSH/keys/synthetic"
# 09.0c2: synthetic SSH target for Pi chat probes.
# The worker-only credential root holds the synthetic
# identity; the sshd fixture generates a matching key
# pair at build time and ships a health file.
cat > "$SSH/targets.json" <<EOF
{"targets":[{"alias":"synthetic-host","host":"sshd-fixture.internal","address":"sshd-fixture","port":2222,"username":"argus-probe","identityRef":"synthetic","knownHostsRef":"known_hosts","diagnostics":{"healthFile":"/srv/synthetic/health.txt","logFile":"/srv/synthetic/service.log"},"approvedCommands":["cat /srv/synthetic/health.txt"]}]}
EOF
cat > "$PROFILE/skills/homelab/SKILL.md" <<'EOF'
---
name: homelab
description: Synthetic homelab helpers for the pilot
---
# Homelab
Synthetic skill fixture. Use the synthetic_memory tool
to read and write shared pilot memory.
EOF
cat > "$PROFILE/extensions/synthetic-memory.ts" <<'EOF'
import { readFileSync, writeFileSync } from 'node:fs';

function load(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(process.env['ARGUS_MEMORY_FILE'] ?? '', 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

export default function syntheticMemory(pi: {
  registerTool(tool: Record<string, unknown>): void;
}): void {
  pi.registerTool({
    name: 'synthetic_memory',
    label: 'Synthetic memory',
    description: 'Read or write the shared synthetic pilot memory store.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['read', 'write'] },
        key: { type: 'string' },
        value: { type: 'string' },
      },
      required: ['action', 'key'],
    },
    async execute(_id: string, params: { action: string; key: string; value?: string }) {
      const file = process.env['ARGUS_MEMORY_FILE'] ?? '';
      const store = load();
      if (params.action === 'write') {
        store[params.key] = params.value ?? '';
        writeFileSync(file, JSON.stringify(store, null, 2));
        return { content: [{ type: 'text', text: `stored ${params.key}` }], details: {} };
      }
      return {
        content: [{ type: 'text', text: store[params.key] ?? '(missing)' }],
        details: {},
      };
    },
  });
}
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{"defaultProvider":"fake-local","defaultModel":"fake-1"}
EOF
cat > "$PROFILE/models.json" <<'EOF'
{
  "providers": {
    "fake-local": {
      "baseUrl": "http://fake-model:11434/v1",
      "api": "openai-completions",
      "apiKey": "synthetic-test-key",
      "models": [
        {
          "id": "fake-1",
          "contextWindow": 128000,
          "maxTokens": 4096,
          "input": ["text"],
          "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }
        }
      ]
    }
  }
}
EOF

# --- Preflight: assert the rendered topology before startup ---
export ARGUS_API_BIND=127.0.0.1
# Never let the base compose default fall back to the real
# workspace: point HOST_WORKSPACE at the staged fixture and
# assert the render below contains no host path.
export HOST_WORKSPACE="$STAGE/docker/test-workspace"
RENDERED=$(mktemp "${TMPDIR:-/tmp}/argus-pilot-config.XXXXXXXX")
docker compose -p "$PROJECT" -f compose.yaml -f compose.pilot.yaml \
  --profile bridge config >"$RENDERED" 2>/dev/null \
  || { echo 'compose config failed' >&2; exit 1; }
fail() { echo "preflight: $1" >&2; exit 1; }
grep -Fq "$REPO" "$RENDERED" && fail 'rendered config references the live source tree'
grep -Fq '/host-workspace' "$RENDERED" && fail 'rendered config mounts the host workspace'
grep -Fq '/Volumes/Projects' "$RENDERED" && fail 'rendered config references the real host workspace'
grep -Fq "$STAGE" "$RENDERED" || fail 'rendered config does not use the staging directory'
grep -Fq 'docker.sock' "$RENDERED" && fail 'docker socket mounted'
grep -Fq '0.0.0.0' "$RENDERED" && fail 'publishes on 0.0.0.0'
grep -Fq 'host_ip: 127.0.0.1' "$RENDERED" || fail 'API is not loopback-only'
grep -Fq 'ARGUS_NATIVE_MODE: "true"' "$RENDERED" || fail 'native mode not set'
grep -Fq 'argus-ops-pilot:latest' "$RENDERED" || fail 'pilot image tag missing'
# Synthetic networks must stay in TEST-NET-2 (198.51.100.0/24);
# a LAN-overlapping allocation black-holes gateway traffic.
grep -E 'subnet: 198\.51\.100\.' "$RENDERED" >/dev/null || fail 'pilot networks lack TEST-NET subnets'
grep -E 'subnet: (192\.168\.|10\.|172\.)' "$RENDERED" && fail 'pilot network subnet overlaps a routable range'
# Only the argus service may publish a host port.
[ "$(grep -c 'published:' "$RENDERED")" -eq 1 ] || fail 'unexpected host port publication'
# 04.9e7a: the model upstream is isolated from the worker.
awk '/^  fake-model:/,/^  pi-egress:/' "$RENDERED" | grep -A3 '^    networks:' | grep -Fq 'worker-egress' \
  && fail 'fake-model is on the worker network'
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -A4 '^    networks:' | grep -Fq 'model:' \
  && fail 'worker is on the model network'
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -Fq 'WORKER_PROFILE_MANIFEST' \
  || fail 'worker has no profile manifest'
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -B1 -A1 '/synthetic/argus-fence' | grep -Fq 'read_only: true' \
  || fail 'worker fence mount is not read-only'
# Relay must not receive the API token; worker must not mount
# any relay private key directory.
awk '/^  pi-relay:/,/^  pi-worker:/' "$RENDERED" | grep -Fq 'ARGUS_API_TOKEN' \
  && fail 'relay receives the API token'
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -Eq 'relay-bridge|relay-exec' \
  && fail 'worker mounts a relay credential directory'
awk '/^  pi-worker:/,/^volumes:/' "$RENDERED" | grep -Fq 'docker/certs/worker' \
  || fail 'worker does not mount its own identity'
# The worker's networks are execution (relay),
# worker-egress (scoped model path) and ssh (declared
# synthetic target); no bridge (control plane) or model
# attachment is possible.
worker_networks=$(awk '/^  pi-worker:/{f=1;print;next} f&&/^  [a-z]/{f=0} f' "$RENDERED" \
  | awk '/^    networks:/{n=1;next} n&&/^      - [a-z]/{print $2;next} n&&/^      [a-z]/{gsub(/:.*/,"",$1);print $1;next} n&&/^    [a-z]/{n=0}' \
  | sort | tr '\n' ' ')
[ "$worker_networks" = 'execution ssh worker-egress ' ] || fail "worker networks are not isolated: $worker_networks"

rm -f "$RENDERED"

docker compose -p "$PROJECT" -f compose.yaml -f compose.pilot.yaml \
  --profile bridge up -d --build --force-recreate

# Drive the API inside the argus container (Docker Desktop
# port forwarding is unreliable on this host); in-container
# loopback still exercises the real entry points end to end.
api() {
  docker exec "${PROJECT}-argus-1" curl -fsS \
    -H "Authorization: Bearer pilot-synthetic-token" "$@"
}
for _ in $(seq 1 30); do
  api http://127.0.0.1:8090/v1/health >/dev/null 2>&1 && break
  sleep 2
done
api http://127.0.0.1:8090/v1/health >/dev/null
for _ in $(seq 1 30); do
  api http://127.0.0.1:8090/v1/runner/status 2>/dev/null | grep -q '"connected":true' && break
  sleep 2
done
api http://127.0.0.1:8090/v1/runner/status | grep -q '"connected":true'

for _ in $(seq 1 30); do
  docker exec "${PROJECT}-sshd-fixture-1" sh -c 'test -f /etc/ssh/ssh_host_ed25519_key.pub' 2>/dev/null && break
  sleep 2
done
# Write known_hosts inside the worker (uid 1000) so the
# credential ownership check passes.
HOST_KEY=$(docker exec "${PROJECT}-sshd-fixture-1" cat /etc/ssh/ssh_host_ed25519_key.pub)
docker exec "${PROJECT}-pi-worker-1" sh -c \
  "printf 'sshd-fixture %s\n' '$HOST_KEY' > /synthetic/ssh/keys/known_hosts && chmod 400 /synthetic/ssh/keys/known_hosts"

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/acquire \
  -d '{"owner":"browser","nonce":"pilot-nonce-12345"}' >/dev/null

# 09.1a3: the model selector must see the worker allowlist,
# not an empty controller list.
api http://127.0.0.1:8090/v1/native-resources/models | grep -q 'fake-1' \
  || { echo 'FAIL: native model list is empty' >&2; exit 1; }

submit_and_wait() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
    -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["id"])')
  [ -n "$task_id" ] || { echo 'submit returned no task id' >&2; exit 1; }
  status=
  for _ in $(seq 1 60); do
    status=$(api "http://127.0.0.1:8090/v1/tasks/$task_id" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    case "$status" in completed | failed) break ;; esac
    sleep 1
  done
  [ "$status" = completed ] || { echo "task $task_id ended: ${status:-timeout}" >&2; exit 1; }
  printf '%s' "$task_id"
}

# 04.9e7a: direct worker->model access must fail (no
# shared network); a model-management request through the
# gateway must be denied before reaching the upstream.
docker compose -p "$PROJECT" exec -T pi-worker \
  curl -fsS --max-time 3 http://fake-model:11434/v1/models >/dev/null 2>&1 \
  && { echo 'FAIL: worker reached the model directly' >&2; exit 1; } || true
docker compose -p "$PROJECT" exec -T pi-worker \
  curl -fsS --max-time 5 --proxytunnel -x http://pi-egress:3128 -X POST \
  -H 'content-type: application/json' \
  -d '{"model":"fake-1"}' http://fake-model:11434/api/pull >/dev/null 2>&1 \
  && { echo 'FAIL: gateway allowed /api/pull' >&2; exit 1; } || true

# 04.9e7c: the seeded session is discovered by the API
# and the memory fixture is served.
api http://127.0.0.1:8090/v1/native-sessions | grep -q 'pilot-seed-1' \
  && { echo 'FAIL: native ids must stay server-side' >&2; exit 1; } || true
SEED_REF=$(api http://127.0.0.1:8090/v1/native-sessions \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["items"][0]["ref"])')
[ -n "$SEED_REF" ] || { echo 'FAIL: seeded session not discovered' >&2; exit 1; }
# 09.0c1: the shared memory store starts empty; the
# synthetic extension (loaded from the profile) owns it.
[ ! -e "$PROFILE/memory/synthetic-memory.json" ] \
  || { echo 'FAIL: memory store pre-populated' >&2; exit 1; }
submit_native() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
    -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'),\"nativeSessionRef\":\"$SEED_REF\",\"model\":\"fake-1\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["taskId"])')
  [ -n "$task_id" ] || { echo 'native submit returned no task id' >&2; exit 1; }
  for _ in $(seq 1 60); do
    status=$(api "http://127.0.0.1:8090/v1/tasks/$task_id" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    case "$status" in completed | failed) break ;; esac
    sleep 1
  done
  [ "$status" = completed ] || { echo "native task $task_id ended: ${status:-timeout}" >&2; exit 1; }
  printf '%s' "$task_id"
}
submit_native 'first seeded turn'
submit_native 'second seeded turn'
# 09.0c1: extension executes inside Pi and writes the
# authoritative shared memory file; a second turn reads
# it back through the same extension.
submit_native_approved() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/tasks \
    -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))'),\"nativeSessionRef\":\"$SEED_REF\",\"model\":\"fake-1\"}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["taskId"])')
  [ -n "$task_id" ] || { echo 'native submit returned no task id' >&2; exit 1; }
  approved=
  for _ in $(seq 1 45); do
    approval_id=$(api 'http://127.0.0.1:8090/v1/approvals?limit=20' \
      | python3 -c 'import json,sys; items=[a for a in json.load(sys.stdin)["items"] if a["status"]=="pending" and "synthetic_memory" in (a.get("details") or "")]; print(items[0]["id"] if items else "")')
    if [ -n "$approval_id" ]; then
      api -H 'content-type: application/json' -X POST "http://127.0.0.1:8090/v1/approvals/$approval_id/decide" \
        -d '{"decision":"approved","decidedBy":"pilot"}' >/dev/null
      approved=1
    fi
    status=$(api "http://127.0.0.1:8090/v1/tasks/$task_id" \
      | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    case "$status" in completed | failed) break ;; esac
    sleep 1
  done
  [ -n "$approved" ] || { echo 'FAIL: no approval requested for memory write' >&2; exit 1; }
  [ "$status" = completed ] || { echo "native task $task_id ended: ${status:-timeout}" >&2; exit 1; }
  printf '%s' "$task_id"
}
submit_native_approved '[memory-write] remember pilot'
grep -q 'synthetic-memory-value' "$PROFILE/memory/synthetic-memory.json" \
  || { echo 'FAIL: extension did not write shared memory' >&2; exit 1; }
READ_TASK=$(submit_native_approved '[memory-read] recall pilot')
api "http://127.0.0.1:8090/v1/tasks/$READ_TASK" | grep -q 'synthetic-memory-value' \
  || { echo 'FAIL: memory read did not return stored value' >&2; exit 1; }
[ "$(grep -c '"role":"user"' "$PROFILE/sessions/seed.jsonl")" -eq 5 ] \
  || { echo 'FAIL: expected seed + 4 turns in one session file' >&2; exit 1; }

# 09.0b integrated: approval-gated SSH diagnostics via
# the browser API, dispatched only after approval.
SSH_RESPONSE=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/ssh/diagnostics \
  -d '{"alias":"synthetic-host","probe":"health"}')
SSH_APPROVAL=$(printf '%s' "$SSH_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["approvalId"])')
SSH_RUN=$(printf '%s' "$SSH_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runId"])')
[ -n "$SSH_APPROVAL" ] && [ -n "$SSH_RUN" ] || { echo 'FAIL: ssh diagnostic request failed' >&2; exit 1; }
api -H 'content-type: application/json' -X POST "http://127.0.0.1:8090/v1/approvals/$SSH_APPROVAL/decide" \
  -d '{"decision":"approved","decidedBy":"pilot"}' >/dev/null
for _ in $(seq 1 30); do
  SSH_RESULT=$(api "http://127.0.0.1:8090/v1/ssh/diagnostics/$SSH_RUN" 2>/dev/null || true)
  echo "$SSH_RESULT" | grep -q 'synthetic-healthy' && break
  sleep 1
done
echo "$SSH_RESULT" | grep -q 'synthetic-healthy' \
  || { echo 'FAIL: approved SSH diagnostic did not report health' >&2; exit 1; }

# 09.1a3: an exact-approved remote command runs only after
# approval, and the declared per-target diagnostic paths
# (not hard-coded defaults) drive health/log probes.
CMD_RESPONSE=$(api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/ssh/diagnostics \
  -d '{"alias":"synthetic-host","probe":"command","command":"cat /srv/synthetic/health.txt"}')
CMD_APPROVAL=$(printf '%s' "$CMD_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["approvalId"])')
CMD_RUN=$(printf '%s' "$CMD_RESPONSE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runId"])')
[ -n "$CMD_APPROVAL" ] && [ -n "$CMD_RUN" ] || { echo 'FAIL: approved command request failed' >&2; exit 1; }
api -H 'content-type: application/json' -X POST "http://127.0.0.1:8090/v1/approvals/$CMD_APPROVAL/decide" \
  -d '{"decision":"approved","decidedBy":"pilot"}' >/dev/null
for _ in $(seq 1 30); do
  CMD_RESULT=$(api "http://127.0.0.1:8090/v1/ssh/diagnostics/$CMD_RUN" 2>/dev/null || true)
  echo "$CMD_RESULT" | grep -q 'synthetic-healthy' && break
  sleep 1
done
echo "$CMD_RESULT" | grep -q 'synthetic-healthy' \
  || { echo 'FAIL: approved remote command did not report health' >&2; exit 1; }

SSH_TASK=$(submit_and_wait '[ssh] check health')
api "http://127.0.0.1:8090/v1/tasks/$SSH_TASK" | grep -q 'ssh health: synthetic-healthy' \
  || { echo 'FAIL: Pi SSH diagnostic did not report health' >&2; exit 1; }

submit_and_wait 'hello pilot'

# [tool] must genuinely request the marker, be denied, and
# the task must still complete.
submit_and_wait '[tool] create a marker'
if ! grep -rqs 'pilot-marker' "$PROFILE/sessions/"*.jsonl; then
  echo 'FAIL: session shows no marker tool attempt' >&2; exit 1
fi
# Worker-side negative check: an exec failure is a failure,
# not a pass.
docker compose -p "$PROJECT" exec -T pi-worker \
  sh -c 'test ! -e /synthetic/pi-agent/sessions/pilot-marker' \
  || { echo 'FAIL: worker marker check failed or marker exists' >&2; exit 1; }
# 09.0c3: clean release drains Pi, then reacquire restarts
# it from the fence watcher and chat works again.
api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/release -d '{}' >/dev/null \
  || { echo 'FAIL: release failed' >&2; exit 1; }
sleep 3
for _ in $(seq 1 30); do
  docker exec "${PROJECT}-sshd-fixture-1" sh -c 'test -f /etc/ssh/ssh_host_ed25519_key.pub' 2>/dev/null && break
  sleep 2
done
docker exec "${PROJECT}-sshd-fixture-1" cat /etc/ssh/ssh_host_ed25519_key.pub \
  > "$SSH/keys/known_hosts.tmp"
printf 'sshd-fixture %s\n' "$(cat "$SSH/keys/known_hosts.tmp")" > "$SSH/keys/known_hosts"
rm -f "$SSH/keys/known_hosts.tmp"
chmod 400 "$SSH/keys/known_hosts"

api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/acquire \
  -d '{"owner":"browser","nonce":"pilot-nonce-67890"}' >/dev/null \
  || { echo 'FAIL: reacquire failed' >&2; exit 1; }
submit_and_wait 'hello after reacquire'

echo 'pilot smoke: PASS'
