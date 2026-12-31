#!/usr/bin/env bash
# Synthetic SSH MVP smoke (09.0a). Stages tracked +
# intended-untracked source into a temp directory
# outside the repo, builds only the worker image,
# and proves a scoped, read-only SSH probe against a
# disposable synthetic sshd on an internal network.
# No real keys, hosts, or credentials are involved.
set -eu
REPO=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
. "$REPO/scripts/lib-stage.sh"
argus_stage_source
STAGE=$ARGUS_STAGE_DIR
trap 'rm -rf "$STAGE"' EXIT
cd "$STAGE"

PROJECT="argus-ssh-smoke-$$"
IMAGE="argus-worker-ssh-smoke:$$"
NETWORK="$PROJECT-net"
CREDS="$STAGE/ssh-creds"
mkdir -p "$CREDS/creds"
trap 'docker rm -f "$PROJECT-sshd" "$PROJECT-worker" >/dev/null 2>&1 || true; docker network rm "$NETWORK" >/dev/null 2>&1 || true; rm -rf "$STAGE"' EXIT

# Synthetic keypair, generated in a disposable container.
docker run --rm alpine:3.20 sh -c '
  apk add --no-cache openssh >/dev/null 2>&1
  ssh-keygen -t ed25519 -N "" -q -f /tmp/synth_key
  cat /tmp/synth_key; echo "---PUB---"; cat /tmp/synth_key.pub
' > "$CREDS/keygen.out"
sed -n '1,/---PUB---/p' "$CREDS/keygen.out" | sed '$d' > "$CREDS/creds/id_ed25519"
sed -n '/---PUB---/,$p' "$CREDS/keygen.out" | sed '1d' > "$CREDS/authorized_key"
chmod 400 "$CREDS/creds/id_ed25519"
rm -f "$CREDS/keygen.out"

cat > "$CREDS/targets.json" <<'EOF'
{
  "targets": [
    {
      "alias": "synthetic-1",
      "host": "synthetic-1.internal",
      "address": "synthetic-sshd",
      "port": 2222,
      "username": "argus-probe",
      "identityRef": "creds/id_ed25519",
      "knownHostsRef": "creds/known_hosts"
    },
    {
      "alias": "wrong-port",
      "host": "synthetic-1.internal",
      "address": "synthetic-sshd",
      "port": 2200,
      "username": "argus-probe",
      "identityRef": "creds/id_ed25519",
      "knownHostsRef": "creds/known_hosts"
    }
  ]
}
EOF
chmod 400 "$CREDS/targets.json"

echo "Building worker image (OpenSSH client, pinned)..."
docker build -q --target worker -t "$IMAGE" . >/dev/null

docker build -q -t "$PROJECT-sshd" "$STAGE/docker/sshd-fixture" >/dev/null
# TEST-NET-2 (RFC 5737): never let Docker's default pool
# hand this synthetic network a LAN-overlapping subnet.
docker network create --internal --subnet 198.51.100.80/28 "$NETWORK" >/dev/null
docker run -d --name "$PROJECT-sshd" --hostname synthetic-sshd --network "$NETWORK" \
  -v "$CREDS/authorized_key:/run/authorized_key:ro" \
  "$PROJECT-sshd" >/dev/null

for _ in $(seq 1 45); do
  docker exec "$PROJECT-sshd" sh -c 'nc -z 127.0.0.1 2222' 2>/dev/null && break || true
  sleep 1
done
docker exec "$PROJECT-sshd" sh -c 'nc -z 127.0.0.1 2222' \
  || { echo "FAIL: synthetic sshd not ready" >&2; docker logs "$PROJECT-sshd" 2>&1 | tail -20 >&2; exit 1; }

# Trusted host key captured from the worker image
# itself (the same OpenSSH client that will connect).
docker run --rm --entrypoint sh --network "$NETWORK" --user root \
  -v "$CREDS:/creds" "$IMAGE" -c \
  'ssh-keyscan -p 2222 -t ed25519 synthetic-sshd > /creds/creds/known_hosts && chmod 400 /creds/creds/known_hosts' \
  || { echo "FAIL: ssh-keyscan" >&2; exit 1; }

run_probe() {
  docker run --rm --entrypoint node --network "$NETWORK" --user worker:worker \
    -v "$CREDS:/creds:ro" "$IMAGE" \
    dist/ssh-cli.js probe --targets /creds/targets.json \
      --root /creds --alias "$1" --probe "$2" ${3:+--lines "$3"}
}

out=$(run_probe synthetic-1 health) || { echo "FAIL: health probe" >&2; exit 1; }
[ "$out" = "synthetic-healthy" ] || { echo "FAIL: unexpected health output: $out" >&2; exit 1; }
out=$(run_probe synthetic-1 log-tail 2) || { echo "FAIL: log-tail probe" >&2; exit 1; }
[ "$out" = "line 2
line 3" ] || { echo "FAIL: unexpected log-tail output: $out" >&2; exit 1; }

# Unknown/changed host key must fail closed.
cp "$CREDS/creds/known_hosts" "$CREDS/creds/known_hosts.good"
printf 'synthetic-sshd ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAAFake\n' > "$CREDS/creds/known_hosts"
chmod 400 "$CREDS/creds/known_hosts"
if run_probe synthetic-1 health >/dev/null 2>&1; then
  echo "FAIL: probe succeeded with a forged host key" >&2
  exit 1
fi
mv "$CREDS/creds/known_hosts.good" "$CREDS/creds/known_hosts"

# Unapproved port must fail.
if run_probe wrong-port health >/dev/null 2>&1; then
  echo "FAIL: probe succeeded on an unapproved port" >&2
  exit 1
fi

# Phase 2 (09.0b): the ssh-only worker execution server
# verifies the cooperative fence and dispatches typed
# ssh_probe commands over HTTP.
# 09.0c2: ssh-only mode requires mTLS. Generate a
# synthetic server and client identity for the smoke.
CERTS="$STAGE/ssh-certs"
mkdir -p "$CERTS"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$CERTS/server.key" -out "$CERTS/server.crt" \
  -subj "/CN=ssh-worker" -addext "subjectAltName=IP:127.0.0.1,DNS:localhost" >/dev/null 2>&1
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$CERTS/client.key" -out "$CERTS/client.crt" \
  -subj "/CN=ssh-client" -addext "subjectAltName=IP:127.0.0.1,DNS:localhost" >/dev/null 2>&1
CLIENT_FP=$(openssl x509 -in "$CERTS/client.crt" -noout -fingerprint -sha256 | cut -d= -f2 | tr -d ':' | tr '[:upper:]' '[:lower:]')

FENCE="$STAGE/ssh-fence"
mkdir -p "$FENCE/lock"
NONCE="synthetic-nonce-$$"
NONCE_HASH=$(printf '%s' "$NONCE" | python3 -c 'import hashlib,sys; print(hashlib.sha256(sys.stdin.read().encode()).hexdigest())')
printf '{"owner":"browser","nonce":"%s","generation":1}' "$NONCE" > "$FENCE/lock/owner.json"
printf '{"state":"browser","epoch":1,"nonceHash":"%s","owner":"browser"}' "$NONCE_HASH" > "$FENCE/journal.json"
mkdir -p "$STAGE/worker-journal"
docker run -d --name "$PROJECT-worker" --network "$NETWORK" \
  -e WORKER_ENABLED=true -e WORKER_SSH_ONLY=true -e WORKER_ID=ssh-worker \
  -e WORKER_EXECUTION_PORT=8092 -e WORKER_FENCE_DIR=/fence \
  -e WORKER_JOURNAL_DIR=/journal \
  -e WORKER_SSH_TARGETS_FILE=/creds/targets.json \
  -e WORKER_SSH_CREDENTIAL_ROOT=/creds \
  -e WORKER_EXECUTION_CERT_FILE=/certs/server.crt \
  -e WORKER_EXECUTION_KEY_FILE=/certs/server.key \
  -e WORKER_EXECUTION_CLIENT_FINGERPRINTS="$CLIENT_FP" \
  -v "$FENCE:/fence:ro" -v "$CREDS:/creds:ro" \
  -v "$CERTS:/certs:ro" \
  -v "$STAGE/worker-journal:/journal" "$IMAGE" >/dev/null
for _ in $(seq 1 30); do
  docker exec "$PROJECT-worker" sh -c 'nc -z 127.0.0.1 8092' 2>/dev/null && break || true
  sleep 1
done
probe_out=$(docker exec "$PROJECT-worker" sh -c 'curl -sk --cert /certs/client.crt --key /certs/client.key -X POST https://127.0.0.1:8092/commands -H "content-type: application/json" -d "{\"protocolVersion\":1,\"kind\":\"request\",\"id\":\"smoke-1\",\"epoch\":1,\"op\":\"ssh_probe\",\"alias\":\"synthetic-1\",\"probe\":\"health\"}"') \
  || { echo "FAIL: execution-server ssh_probe" >&2; exit 1; }
case "$probe_out" in
  *'"op":"ssh_probe"'*synthetic-healthy*) ;;
  *) echo "FAIL: unexpected ssh_probe response: $probe_out" >&2; exit 1 ;;
esac
# Wrong epoch must be denied by the fence lease check.
bad_out=$(docker exec "$PROJECT-worker" sh -c 'curl -sk --cert /certs/client.crt --key /certs/client.key -o /dev/null -w "%{http_code}" -X POST https://127.0.0.1:8092/commands -H "content-type: application/json" -d "{\"protocolVersion\":1,\"kind\":\"request\",\"id\":\"smoke-2\",\"epoch\":99,\"op\":\"ssh_probe\",\"alias\":\"synthetic-1\",\"probe\":\"health\"}"')
[ "$bad_out" = 403 ] || { echo "FAIL: stale-epoch ssh_probe returned $bad_out" >&2; exit 1; }
docker rm -f "$PROJECT-worker" >/dev/null

echo "ssh smoke: PASS"
