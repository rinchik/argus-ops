#!/usr/bin/env bash
# Isolated verification gate (task 00.0, plan X1). Stages a sanitized
# copy of the source tree outside the repo, asserts the rendered test
# Compose configuration, then runs the in-container isolation check and
# the requested command (default: npm run verify). Never uses the real
# `.env`, the host workspace, or the production Compose project.
#
# Usage:
#   ./scripts/verify.sh
#   ./scripts/verify.sh -- npm run test -- test/pi-client.test.ts
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib-stage.sh
. "$script_dir/lib-stage.sh"

cmd=(npm run verify)
if [ $# -gt 0 ]; then
  if [ "$1" = "--" ]; then
    shift
    [ $# -gt 0 ] && cmd=("$@")
  else
    echo "usage: $0 [-- <command>...]" >&2
    exit 2
  fi
fi

trap argus_cleanup_stage EXIT
argus_stage_source
argus_clean_env
argus_preflight argus-ops-test test test

set +e
docker compose --env-file "$ARGUS_STAGE_DIR/docker/test.env" \
  -p argus-ops-test --profile test run --rm --no-deps --build test \
  sh -c './scripts/check-isolation.sh; exec "$@"' sh "${cmd[@]}"
status=$?
exit "$status"
