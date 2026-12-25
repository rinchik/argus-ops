# Sourced helper for scripts/verify.sh and scripts/dev.sh (task 00.0, X1).
# Do not execute directly. Bash 3.2 compatible (macOS host).
#
# Stages tracked files plus intended untracked (non-ignored) files from
# the git worktree into a temporary directory OUTSIDE the repository,
# rejecting secret/data paths and symlinks, then asserts the rendered
# Compose configuration before any build or run is permitted.

_argus_fail() {
  echo "argus isolation: $1" >&2
  exit 1
}

# Returns 0 when the path must never be staged (secret, data, artifact,
# or dependency), 1 otherwise. .env.example is the only allowed env file.
argus_is_rejected_path() {
  case "$1" in
    .env.example | docker/test.env) return 1 ;;
    .env | .env.* | *.env) return 0 ;;
    *.sqlite | *.sqlite-* | *.db | *.db-* | *.pem | *.key | *.p12 | *.log)
      return 0
      ;;
    .git/* | */.git/* | node_modules/* | */node_modules/* | dist/* | */dist/*)
      return 0
      ;;
    data/* | */data/* | coverage/* | */coverage/*)
      return 0
      ;;
    quarantine/* | */quarantine/*) return 0 ;;
    *) return 1 ;;
  esac
}

# Sets ARGUS_STAGE_DIR (temporary dir outside the repo) and
# ARGUS_REPO_ROOT on success.
argus_stage_source() {
  local script_dir repo_root stage
  script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  repo_root=$(cd "$script_dir/.." && pwd)
  [ -d "$repo_root/.git" ] || _argus_fail "not a git worktree: $repo_root"
  stage=$(mktemp -d "${TMPDIR:-/tmp}/argus-ops-test.XXXXXXXX") \
    || _argus_fail "could not create staging directory"
  case "$stage" in
    "$repo_root"/*) rm -rf "$stage"; _argus_fail "staging directory inside repo" ;;
  esac
  ARGUS_REPO_ROOT=$repo_root
  ARGUS_STAGE_DIR=$stage
  export ARGUS_REPO_ROOT ARGUS_STAGE_DIR

  local path src dest
  while IFS= read -r -d '' path; do
    if argus_is_rejected_path "$path"; then
      rm -rf "$stage"; _argus_fail "refusing to stage rejected path: $path"
    fi
    src="$repo_root/$path"
    [ -L "$src" ] && { rm -rf "$stage"; _argus_fail "refusing to stage symlink: $path"; }
    [ -f "$src" ] || continue
    dest="$stage/$path"
    mkdir -p "$(dirname "$dest")"
    cp -p "$src" "$dest" || { rm -rf "$stage"; _argus_fail "could not stage: $path"; }
  done < <(git -C "$repo_root" ls-files -z --cached --others --exclude-standard)

  if [ -n "$(find "$stage" -type l -print -quit 2>/dev/null)" ]; then
    rm -rf "$stage"; _argus_fail "staged tree contains a symlink"
  fi
  if [ -n "$(find "$stage" \( -name '.env' -o -name '*.sqlite*' -o -name '*.db' -o -name '*.db-*' -o -name '*.pem' -o -name '*.key' \) -print -quit 2>/dev/null)" ]; then
    rm -rf "$stage"; _argus_fail "staged tree contains a secret or data file"
  fi
  for required in compose.test.yaml docker/test.env Dockerfile package.json; do
    [ -f "$stage/$required" ] || { rm -rf "$stage"; _argus_fail "staged tree missing $required"; }
  done
}

# Drop inherited application / Compose variables, keeping only PATH,
# HOME, TMPDIR, LANG/LC_* and Docker client settings. Sets COMPOSE_FILE.
argus_clean_env() {
  local name saved_path saved_home saved_tmpdir saved_lang saved_lc_all saved_lc_ctype
  local saved_stage=${ARGUS_STAGE_DIR:-} saved_repo=${ARGUS_REPO_ROOT:-}
  local saved_docker_host= saved_docker_context= saved_docker_config=
  saved_path=$PATH; saved_home=$HOME; saved_tmpdir=${TMPDIR:-}
  saved_lang=${LANG:-}; saved_lc_all=${LC_ALL:-}; saved_lc_ctype=${LC_CTYPE:-}
  [ -n "${DOCKER_HOST:-}" ] && saved_docker_host=$DOCKER_HOST
  [ -n "${DOCKER_CONTEXT:-}" ] && saved_docker_context=$DOCKER_CONTEXT
  [ -n "${DOCKER_CONFIG:-}" ] && saved_docker_config=$DOCKER_CONFIG
  for name in $(compgen -e); do
    case "$name" in
      ARGUS_* | HOST_WORKSPACE | COMPOSE_* | DOCKER_*) unset "$name" ;;
    esac
  done
  PATH=$saved_path; export PATH
  [ -n "$saved_home" ] && { HOME=$saved_home; export HOME; }
  [ -n "$saved_tmpdir" ] && { TMPDIR=$saved_tmpdir; export TMPDIR; }
  [ -n "$saved_lang" ] && { LANG=$saved_lang; export LANG; }
  [ -n "$saved_lc_all" ] && { LC_ALL=$saved_lc_all; export LC_ALL; }
  [ -n "$saved_lc_ctype" ] && { LC_CTYPE=$saved_lc_ctype; export LC_CTYPE; }
  [ -n "$saved_docker_host" ] && { DOCKER_HOST=$saved_docker_host; export DOCKER_HOST; }
  [ -n "$saved_docker_context" ] && { DOCKER_CONTEXT=$saved_docker_context; export DOCKER_CONTEXT; }
  [ -n "$saved_docker_config" ] && { DOCKER_CONFIG=$saved_docker_config; export DOCKER_CONFIG; }
  export ARGUS_STAGE_DIR=$saved_stage ARGUS_REPO_ROOT=$saved_repo
  export ARGUS_TEST_SOURCE_DIR=$ARGUS_STAGE_DIR
  export COMPOSE_FILE=$ARGUS_STAGE_DIR/compose.test.yaml
}

# Render the Compose config for $1 project / $2 profile / $3 service and
# assert isolation. $4 = "dev" permits only the synthetic fixture
# workspace mount; anything else forbids /host-workspace entirely.
# Sets ARGUS_RENDERED_FILE for cleanup. Fails closed without dumping
# the rendered config.
argus_preflight() {
  local project=$1 profile=$2 service=$3 kind=${4:-test}
  local rendered services
  rendered=$(mktemp "${TMPDIR:-/tmp}/argus-ops-test-config.XXXXXXXX") \
    || _argus_fail "could not create rendered-config file"
  ARGUS_RENDERED_FILE=$rendered
  export ARGUS_RENDERED_FILE
  docker compose --env-file "$ARGUS_STAGE_DIR/docker/test.env" \
    -p "$project" --profile "$profile" config >"$rendered" 2>/dev/null \
    || _argus_fail "compose config failed for profile $profile (see docker compose config output manually)"
  services=$(docker compose --env-file "$ARGUS_STAGE_DIR/docker/test.env" \
    -p "$project" --profile "$profile" config --services 2>/dev/null) \
    || _argus_fail "compose config --services failed"
  [ "$services" = "$service" ] || _argus_fail "expected only service '$service', got: $services"
  grep -Fq "$ARGUS_STAGE_DIR" "$rendered" \
    || _argus_fail "rendered config does not use the staging directory"
  grep -Fq "$ARGUS_REPO_ROOT" "$rendered" \
    && _argus_fail "rendered config references the live source tree"
  grep -Fq 'path: .env' "$rendered" \
    && _argus_fail "rendered config injects a real .env"
  grep -Fq 'docker.sock' "$rendered" && _argus_fail "rendered config mounts the Docker socket"
  grep -Fq '0.0.0.0' "$rendered" && _argus_fail "rendered config publishes on 0.0.0.0"
  grep -Eq '(^|[^a-z-])argus-data:' "$rendered" && _argus_fail "rendered config uses production data volume"
  grep -Eq '(^|[^a-z-])argus-pi-config:' "$rendered" && _argus_fail "rendered config uses production pi-config volume"
  grep -Fq 'ARGUS_INTEGRATION_TESTS: "1"' "$rendered" \
    && _argus_fail "integration tests must stay disabled in isolated runs"
  grep -Fq 'test-fake-api-token-not-real' "$rendered" \
    || _argus_fail "synthetic test env was not loaded into the rendered config"
  if [ "$kind" = dev ]; then
    grep -Fq '/host-workspace' "$rendered" \
      || _argus_fail "dev config is missing the synthetic workspace fixture mount"
    grep -Fq "$ARGUS_STAGE_DIR/docker/test-workspace" "$rendered" \
      || _argus_fail "dev workspace mount is not the staged synthetic fixture"
  else
    grep -Fq '/host-workspace' "$rendered" \
      && _argus_fail "test config must not mount any workspace"
  fi
  return 0
}

argus_cleanup_stage() {
  [ -n "${ARGUS_STAGE_DIR:-}" ] && [ -d "$ARGUS_STAGE_DIR" ] && rm -rf "$ARGUS_STAGE_DIR"
  [ -n "${ARGUS_RENDERED_FILE:-}" ] && [ -f "$ARGUS_RENDERED_FILE" ] && rm -f "$ARGUS_RENDERED_FILE"
}
