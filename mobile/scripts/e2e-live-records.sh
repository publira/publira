#!/usr/bin/env bash
# The rows of the E2E database that a run of the app's live group reads and
# changes, as the group expects to find them. e2e-test.sh applies them before
# each run, so the group passes again on a stack it has already run on.
#
# Kept out of e2e/scripts/db-setup.sh, because the Playwright suites share that
# script and read the same tenant's announcements and the same member's bell.
set -euo pipefail

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "${MOBILE_DIR}/.." && pwd)"

# shellcheck source=../../e2e/scripts/lib.sh
source "${REPO_ROOT}/e2e/scripts/lib.sh"

for scenario in 310_mobile_reader_records 830_mobile_reader_mfa; do
  sql="${REPO_ROOT}/db/seeds/scenarios/${scenario}.sql"
  e2e_log "applying ${sql}"
  PGCONNECT_TIMEOUT=5 psql "${PUBLIRA_DB_URL}" -v ON_ERROR_STOP=1 -q -f "${sql}"
done
