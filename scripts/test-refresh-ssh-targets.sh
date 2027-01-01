#!/bin/sh
# Synthetic self-test for refresh-ssh-targets.mjs. Uses only
# TEST-NET addresses and temporary files; never touches the
# operator's ~/.ssh or credential directory.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

mkdir -p "$TMP/creds/keys" "$TMP/config.d"
printf 'synthetic-key' > "$TMP/creds/keys/id_ed25519"
chmod 400 "$TMP/creds/keys/id_ed25519"
printf 'synthetic known hosts' > "$TMP/creds/keys/known_hosts"
chmod 400 "$TMP/creds/keys/known_hosts"

cat > "$TMP/ssh_config" <<EOF
Include $TMP/config.d/*

Host alpha
    HostName 192.0.2.10
    User alice
    IdentityFile $TMP/creds/keys/id_ed25519

Host beta
    HostName 192.0.2.20
    Port 2222
    User bob
    IdentityFile $TMP/creds/keys/id_ed25519

Host via-jump
    HostName 192.0.2.30
    ProxyJump alpha
    User carol

Host no-key
    HostName 192.0.2.40
    User dave
    IdentityFile $TMP/creds/keys/missing
EOF

cat > "$TMP/config.d/extra" <<EOF
Host gamma
    HostName 192.0.2.50
    User gail
    IdentityFile $TMP/creds/keys/id_ed25519
EOF

# Prior state: a removed alias, and beta at an old destination
# carrying operator declarations that must not be carried over.
cat > "$TMP/creds/targets.json" <<EOF
{"targets":[
  {"alias":"legacy","host":"192.0.2.99","address":"192.0.2.99","port":22,"username":"old","identityRef":"keys/id_ed25519","knownHostsRef":"keys/known_hosts"},
  {"alias":"beta","host":"192.0.2.99","address":"192.0.2.99","port":22,"username":"bob","identityRef":"keys/id_ed25519","knownHostsRef":"keys/known_hosts","approvedCommands":["uptime"],"diagnostics":{"logFile":"/var/log/old.log"}}
]}
EOF
chmod 400 "$TMP/creds/targets.json"

printf 'ARGUS_EGRESS_SSH_HOSTS=stale:22\nOTHER=keep\n' > "$TMP/env"

# Default selection: config is authoritative (gamma via Include
# appears, legacy disappears, via-jump/no-key are skipped).
node "$ROOT/scripts/refresh-ssh-targets.mjs" \
  --config "$TMP/ssh_config" \
  --credential-dir "$TMP/creds" \
  --output "$TMP/creds/targets.json" \
  --env-file "$TMP/env"

node -e '
const fs = require("node:fs");
const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (doc.targets.map((t) => t.alias).sort().join(",") !== "alpha,beta,gamma") {
  throw new Error("unexpected targets: " + JSON.stringify(doc.targets));
}
const beta = doc.targets.find((t) => t.alias === "beta");
if (beta.address !== "192.0.2.20" || beta.port !== 2222 || beta.username !== "bob") {
  throw new Error("beta mapping wrong: " + JSON.stringify(beta));
}
if (beta.approvedCommands || beta.diagnostics) {
  throw new Error("changed destination carried prior declarations: " + JSON.stringify(beta));
}
if (beta.identityRef !== "keys/id_ed25519" || beta.knownHostsRef !== "keys/known_hosts") {
  throw new Error("refs wrong: " + JSON.stringify(beta));
}
const env = fs.readFileSync(process.argv[2], "utf8");
const egressParts = env.split("\n").find((l) => l.startsWith("ARGUS_EGRESS_SSH_HOSTS="))?.slice("ARGUS_EGRESS_SSH_HOSTS=".length).split(",").sort().join(",");
if (egressParts !== "192.0.2.10:22,192.0.2.20:2222,192.0.2.50:22") {
  throw new Error("egress line wrong: " + env);
}
if (!env.includes("OTHER=keep")) throw new Error("unrelated env line changed");
const mode = fs.statSync(process.argv[1]).mode & 0o777;
if (mode !== 0o400) throw new Error("targets mode " + mode.toString(8));
' "$TMP/creds/targets.json" "$TMP/env"

# Explicit --alias restricts; --remove excludes from default set.
node "$ROOT/scripts/refresh-ssh-targets.mjs" \
  --config "$TMP/ssh_config" --credential-dir "$TMP/creds" \
  --output "$TMP/only-alpha.json" --alias alpha --alias gamma --remove gamma --dry-run \
  > "$TMP/only-alpha.out"
grep -q '"alias": "alpha"' "$TMP/only-alpha.out" || { echo "alpha missing from explicit run"; exit 1; }
grep -q '"alias": "gamma"' "$TMP/only-alpha.out" && { echo "gamma not removed"; exit 1; }

# Env file missing the variable: must fail BEFORE replacing targets.
cp "$TMP/creds/targets.json" "$TMP/before.json"
printf 'OTHER=keep\n' > "$TMP/bad-env"
if node "$ROOT/scripts/refresh-ssh-targets.mjs" \
  --config "$TMP/ssh_config" --credential-dir "$TMP/creds" \
  --output "$TMP/creds/targets.json" --env-file "$TMP/bad-env" 2>/dev/null; then
  echo "expected failure for env file without ARGUS_EGRESS_SSH_HOSTS"; exit 1
fi
cmp "$TMP/before.json" "$TMP/creds/targets.json" || { echo "targets replaced despite env failure"; exit 1; }

echo "refresh-ssh-targets synthetic test passed"
