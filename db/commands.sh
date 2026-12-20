#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

# A host-side stack and the E2E stacks export a URL that does not use the
# Dev Container's Compose service name.
db_url="${PUBLIRA_DB_URL:-postgres://postgres:password@db:5432/publira?sslmode=disable}"
tenant_port="${PUBLIRA_EDGE_PORT:-3080}"
command="$1"

if [[ $# -ne 1 ]]; then
  echo 'Database commands read their inputs from environment variables.' >&2
  exit 2
fi

grant_roles() {
  psql --dbname="${db_url}" -q -v ON_ERROR_STOP=1 -f seeds/prod.sql
}

case "${command}" in
  console)
    exec psql --dbname="${db_url}"
    ;;
  create)
    name="${PUBLIRA_DB_MIGRATION_NAME:-}"
    if [[ -z "${name}" ]]; then
      echo 'Set PUBLIRA_DB_MIGRATION_NAME to create a migration.' >&2
      exit 2
    fi
    exec migrate create -ext sql -dir ./migrations -tz UTC -- "${name}"
    ;;
  drop)
    exec psql --dbname="${db_url}" -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
    ;;
  migrate)
    migrate -path ./migrations -database "${db_url}" up
    # Newly created tables need the baseline grants before the app can use them.
    grant_roles
    ;;
  rollback)
    migrate -path ./migrations -database "${db_url}" down 1
    # The blanket grants run before grants that name a table the rollback may have dropped.
    grant_roles || true
    ;;
  seed)
    seed="${PUBLIRA_DB_SEED:-}"
    if [[ "${seed}" != dev && "${seed}" != prod ]]; then
      echo 'Set PUBLIRA_DB_SEED to dev or prod.' >&2
      exit 2
    fi
    exec psql --dbname="${db_url}" -v "tenant_port=${tenant_port}" -f "seeds/${seed}.sql"
    ;;
  *)
    echo "Unknown database command: ${command}" >&2
    exit 2
    ;;
esac
