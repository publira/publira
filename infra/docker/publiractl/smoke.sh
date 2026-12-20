#!/usr/bin/env bash
set -euo pipefail

compose() { docker compose -p "publira-publiractl-smoke" -f infra/docker/publiractl/compose.smoke.yaml "$@"; }
secrets="$(mktemp -d)"
cleanup() { compose down -v > /dev/null 2>&1 || true; }
trap 'cleanup; rm -rf "${secrets}"' EXIT
cleanup
compose run --rm -T publiractl db migrate
compose run --rm -T publiractl db migrate
head="$(find db/migrations -name '*.up.sql' -printf '%f\n' | cut -d_ -f1 | sort -n | tail -1)"
version="$(compose run --rm -T publiractl db version)"
if [ "${version}" != "$(printf 'version %s\ndirty false' "${head}")" ]; then
  echo "smoke failed: db version reported ${version}, want version ${head}, not dirty" >&2
  exit 1
fi
roles="public admin platform outbox ticker content-stats"
flags=""
for role in ${roles}; do
  printf 'smoke-%s' "${role}" > "${secrets}/${role}"
  flags="${flags} --${role}-password-file /run/secrets/${role}"
done
# The image runs as nonroot, which has to read what the runner wrote.
chmod 0755 "${secrets}" && chmod 0644 "${secrets}"/*
compose run --rm -T -v "${secrets}:/run/secrets:ro" publiractl db roles ${flags}
compose run --rm -T publiractl db roles
compose exec -T db psql "postgres://publira_admin:smoke-admin@127.0.0.1:5432/publira" -tAc 'SELECT count(*) FROM tenants' > /dev/null
echo "smoke ok: publiractl migrated an empty database to ${head} and created roles that sign in"
