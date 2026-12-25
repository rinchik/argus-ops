#!/usr/bin/env bash
# Isolated development watch mode (task 00.0, plan X1). Same staging,
# synthetic env, and pre-flight assertions as scripts/verify.sh; the
# only workspace mount is the committed synthetic fixture. Ports are
# loopback only and the project is separate from production.
#
# Usage: ./scripts/dev.sh
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib-stage.sh
. "$script_dir/lib-stage.sh"

trap argus_cleanup_stage EXIT
argus_stage_source
argus_clean_env
argus_preflight argus-ops-test-dev dev dev dev

docker compose --env-file "$ARGUS_STAGE_DIR/docker/test.env" \
  -p argus-ops-test-dev --profile dev run --rm --no-deps --build --service-ports dev npm run dev
