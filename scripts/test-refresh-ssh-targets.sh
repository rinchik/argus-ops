#!/bin/sh
# Synthetic self-test for refresh-ssh-targets.mjs. Uses only
# TEST-NET addresses and temporary files; never touches the
# operator's ~/.ssh or credential directory.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

mkdir -p "$TMP/creds/keys"
printf 'synthetic-key' > "$TMP/creds/keys/id_ed25519"
chmod 400 "$TMP/creds/keys/id_ed25519"
printf 'synthetic known hosts' > "$TMP/creds/keys/known_hosts"
chmod 400 "$TMP/creds/keys/known_hosts"

cat > "$TMP/ssh_config" <<EOF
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

printf 'ARGUS_EGRESS_SSH_HOSTS=stale:22\nOTHER=keep\n' > "$TMP/env"

node "$ROOT/scripts/refresh-ssh-targets.mjs" \
  --config "$TMP/ssh_config" \
  --credential-dir "$TMP/creds" \
  --output "$TMP/creds/targets.json" \
  --env-file "$TMP/env" \
  --alias alpha --alias beta --alias via-jump --alias no-key

node -e '
const fs = require("node:fs");
const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (doc.targets.map((t) => t.alias).join(",") !== "alpha,beta") {
  throw new Error("unexpected targets: " + JSON.stringify(doc.targets));
}
const beta = doc.targets[1];
if (beta.address !== "192.0.2.20" || beta.port !== 2222 || beta.username !== "bob") {
  throw new Error("beta mapping wrong: " + JSON.stringify(beta));
}
if (beta.identityRef !== "keys/id_ed25519" || beta.knownHostsRef !== "keys/known_hosts") {
  throw new Error("refs wrong: " + JSON.stringify(beta));
}
const env = fs.readFileSync(process.argv[2], "utf8");
if (!env.includes("ARGUS_EGRESS_SSH_HOSTS=192.0.2.10:22,192.0.2.20:2222")) {
  throw new Error("egress line wrong: " + env);
}
if (!env.includes("OTHER=keep")) throw new Error("unrelated env line changed");
const mode = fs.statSync(process.argv[1]).mode & 0o777;
if (mode !== 0o400) throw new Error("targets mode " + mode.toString(8));
' "$TMP/creds/targets.json" "$TMP/env"

echo "refresh-ssh-targets synthetic test passed"
