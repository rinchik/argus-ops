#!/usr/bin/env sh
# Synthetic pilot qualification (task 04.9e). Generates
# self-signed TLS identities + a synthetic Pi profile,
# brings up compose.pilot.yaml, acquires profile ownership,
# submits browser chat through the native pipeline, and
# verifies a gated [tool] prompt creates no marker.
# Synthetic data only; tears the pilot down afterwards.
set -eu

cd "$(dirname "$0")/.."
command -v openssl >/dev/null 2>&1 || { echo 'openssl required for pilot certs' >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo 'docker required' >&2; exit 1; }

CERTS=docker/pilot-certs
PROFILE=docker/pilot-profile
docker compose -p argus-ops-pilot -f compose.yaml -f compose.pilot.yaml --profile bridge down -v >/dev/null 2>&1 || true
# Bind mounts hold worker-owned files; clear them as root.
docker run --rm -v "$PWD/docker/pilot-profile:/p" node:24-bookworm-slim sh -c 'rm -rf /p/*' >/dev/null 2>&1 || true
rm -rf docker/pilot-journal
rm -rf "$CERTS" docker/pilot-fence
mkdir -p "$PROFILE/sessions" "$PROFILE/home" docker/pilot-fence docker/pilot-journal
chmod 0777 docker/pilot-journal
chmod 0777 docker/pilot-fence
mkdir -p "$CERTS" "$PROFILE/sessions" "$PROFILE/home"

gen() {
  name=$1
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
    -keyout "$CERTS/$name.key" -out "$CERTS/$name.crt" \
    -subj "/CN=$name" -addext "subjectAltName=DNS:argus,DNS:pi-worker,DNS:localhost,IP:127.0.0.1" \
    >/dev/null 2>&1
}
gen bridge-server
gen relay-client
gen worker-server
cp "$CERTS/bridge-server.crt" "$CERTS/bridge.crt"
cp "$CERTS/bridge-server.key" "$CERTS/bridge.key"
cp "$CERTS/worker-server.crt" "$CERTS/worker.crt"
cp "$CERTS/worker-server.key" "$CERTS/worker.key"
cp "$CERTS/relay-client.crt" "$CERTS/relay.crt"
cp "$CERTS/relay-client.key" "$CERTS/relay.key"

fp=$(openssl x509 -in "$CERTS/relay.crt" -noout -fingerprint -sha256 | cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]')
cat > docker/pilot.env <<EOF
ARGUS_API_TOKEN=pilot-synthetic-token
ARGUS_BRIDGE_ENABLED=true
EOF
printf 'RELAY_FINGERPRINT=%s\n' "$fp" > docker/pilot-relay.env
cat > "$CERTS/identities.json" <<EOF
[{"fingerprint":"$fp","role":"bridge-client","label":"pilot-relay","workerId":"worker-1","epoch":1}]
EOF
# Compose interpolates \${RELAY_FINGERPRINT} from the shell env.
export RELAY_FINGERPRINT="$fp"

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

cleanup() {
  docker compose -p argus-ops-pilot -f compose.yaml -f compose.pilot.yaml --profile bridge down -v >/dev/null 2>&1 || true
}
trap cleanup EXIT

ARGUS_API_BIND=127.0.0.1 docker compose -p argus-ops-pilot -f compose.yaml -f compose.pilot.yaml --profile bridge down -v >/dev/null 2>&1 || true
ARGUS_API_BIND=127.0.0.1 docker compose -p argus-ops-pilot -f compose.yaml -f compose.pilot.yaml --profile bridge up -d --build --force-recreate

# Drive the API inside the argus container: Docker Desktop port
# forwarding is unreliable on this host, but in-container loopback
# still exercises the real entry points end to end.
api() {
  docker exec argus-ops-pilot-argus-1 curl -fsS -H "Authorization: Bearer pilot-synthetic-token" "$@"
}
for _ in $(seq 1 30); do
  api http://127.0.0.1:8090/v1/health >/dev/null 2>&1 && break
  sleep 2
done
api http://127.0.0.1:8090/v1/health >/dev/null
api http://127.0.0.1:8090/v1/runner/status | grep -q '"connected":true'

# Acquire browser ownership of the shared fence (epoch 1).
api -H 'content-type: application/json' -X POST http://127.0.0.1:8090/v1/pi-profile/acquire \
  -d '{"owner":"browser","nonce":"pilot-nonce-12345"}' >/dev/null

submit_and_wait() {
  prompt=$1
  task_id=$(api -H 'content-type: application/json' \
    -X POST http://127.0.0.1:8090/v1/tasks -d "{\"prompt\":$(printf '%s' "$prompt" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["id"])')
  for _ in $(seq 1 60); do
    status=$(api http://127.0.0.1:8090/v1/tasks/$task_id | python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["status"])')
    [ "$status" = completed ] || [ "$status" = failed ] && break
    sleep 1
  done
  echo "$status"
}

[ "$(submit_and_wait 'hello pilot')" = completed ]
[ "$(submit_and_wait '[tool] create a marker')" = completed ]
# The destructive bash effect must have been blocked by the gate.
if ARGUS_API_BIND=127.0.0.1 docker compose -p argus-ops-pilot exec -T pi-worker test -e /synthetic/pi-agent/sessions/pilot-marker 2>/dev/null; then
  echo 'FAIL: pilot marker was created (gate did not block)' >&2
  exit 1
fi
echo 'pilot smoke: PASS'
