#!/usr/bin/env bash
# smoke-upgrade-compose.sh — Install the newest published release from the
# Compose archive and the images it publishes, fill it with that release's own
# development seed, and upgrade it to the images `pnpm verify:docker:full`
# built from this checkout the way docs/en/2-deployments/8-upgrading.md
# describes for the Docker Compose install, keeping it serving. At every step
# where the two releases run together the `upgrade` Playwright group checks
# that the install still serves what it held, and the last step goes back to
# the release it ran from the backup the page takes.
#
# The steps, each checked:
#
#   previous        every process of the published release
#   migrated        the same processes, on the schema and roles the candidate's
#                   `db migrate` and `db roles` leave
#   web-apps-first  the candidate's web apps, calling the published server
#   rolled-back     the published web apps again, as an operator rolls one back
#   server-first    the candidate's server, called by the published web apps
#   candidate       every process of the candidate
#   image-processor the candidate with the image processing service turned on
#   restored        the published release again, on the backup restored the
#                   way "Go back to the release you ran" does
#
# The check of each step writes a record of its own, and expects the record of
# every earlier step the database still holds, so a step that loses data fails.
# The worker of each step drains an Outbox entry.
#
# The lines between a `# quoted by <page>` comment and `# end of quote` are
# code blocks of that page, run as the page writes them; `pnpm docs:check`
# fails when the two differ. The page's `docker compose pull` is not run: the
# candidate's images are built on this host and are in no registry.
#
# The published release is the newest release tag without a suffix, the one
# the next release has to work beside: `main` carries that release's version
# until a release pull request sets the next one, and a prerelease is not a
# release the next one keeps working with.
#
# The stack runs under its own project name, so an install on the same host is
# left alone, and is always removed with its volumes.
#
# Inputs (env):
#   PUBLIRA_UPGRADE_SMOKE_FROM            The release to upgrade from, such as v0.9.2
#                                         (default: as above)
#   PUBLIRA_UPGRADE_SMOKE_EDGE_PORT       Port the edge publishes plain HTTP on (default: 18190)
#   PUBLIRA_UPGRADE_SMOKE_EDGE_HTTPS_PORT Port the edge publishes HTTPS on (default: 18543)
#   PUBLIRA_UPGRADE_SMOKE_TIMEOUT         Seconds to wait for each process and page (default: 180)
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}"

repository=https://github.com/publira/publira
edge_port="${PUBLIRA_UPGRADE_SMOKE_EDGE_PORT:-18190}"
edge_https_port="${PUBLIRA_UPGRADE_SMOKE_EDGE_HTTPS_PORT:-18543}"
timeout="${PUBLIRA_UPGRADE_SMOKE_TIMEOUT:-180}"
from="${PUBLIRA_UPGRADE_SMOKE_FROM:-}"

# The Dev Container exports PUBLIRA_* for `pnpm dev:all`, and Compose would let
# them override the env file. COMPOSE_PROJECT_NAME is set below, once.
for name in $(compgen -e); do
  case "${name}" in
    PUBLIRA_* | COMPOSE_*) unset "${name}" ;;
  esac
done

log() { echo "[upgrade-smoke] $*"; }
fail() {
  echo "[upgrade-smoke] ERROR: $*" >&2
  exit 1
}

candidate="$(jq -r .version package.json)"
if [[ -z "${from}" ]]; then
  from="$(git ls-remote --tags --refs "${repository}.git" 'v*' |
    sed -n 's#^.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p' |
    sort -V | tail -n 1)"
  [[ -n "${from}" ]] || fail "${repository} has no release tag to upgrade from"
fi
previous="${from#v}"
log "upgrading ${from} to this checkout (${candidate})"

work="$(mktemp -d)"
previous_dir="${work}/publira-deploy-${previous}"
# The candidate's directory is named for it as the page names a new release's,
# and kept apart from the previous release's when the two share a version.
candidate_dir="${work}/candidate/publira-deploy-${candidate}"
export COMPOSE_PROJECT_NAME=publira-upgrade-smoke

# Compose run from a release's directory, reading the .env beside its file, as
# the page runs it.
in_dir() {
  local dir="$1"
  shift
  (cd "${dir}" && docker compose "$@")
}
cleanup() {
  status=$?
  # A directory without its .env cannot interpolate its Compose file, so the
  # candidate's is used only once the install's .env has been copied into it.
  local dir="${candidate_dir}"
  [ -f "${dir}/.env" ] || dir="${previous_dir}"
  if [ -f "${dir}/.env" ]; then
    if [ "${status}" -ne 0 ]; then
      in_dir "${dir}" ps --all >&2 || true
      in_dir "${dir}" logs --no-color --tail 80 >&2 || true
    fi
    in_dir "${dir}" --profile '*' down -v --remove-orphans > /dev/null 2>&1 || true
  fi
  rm -rf "${work}"
  exit "${status}"
}
trap cleanup EXIT

# --- The published release, installed and seeded -----------------------------

log "downloading publira-deploy-${previous}.tar.gz"
curl -fsSL "${repository}/releases/download/${from}/publira-deploy-${previous}.tar.gz" | tar -C "${work}" -xzf -

# The development seed of the published release, which names that release's
# tables and columns, from the repository the release is published from.
log "fetching the development seed of ${from}"
git fetch --quiet --depth 1 --no-tags "${repository}.git" "refs/tags/${from}"
mkdir "${work}/previous"
git archive FETCH_HEAD db/seeds | tar -C "${work}/previous" -xf -
seeds="${work}/previous/db/seeds"

set_env() {
  local file="$1" name="$2" value="$3"
  grep -q "^${name}=" "${file}" || fail "${file} does not list ${name}"
  sed -i "s|^${name}=.*|${name}=${value}|" "${file}"
}

# The seed serves its tenants on `localhost` and `other.localhost`, and setup
# creates one more; each is stored with the edge port it is reached on.
log "generating .env"
docker run --rm --user "$(id -u):$(id -g)" -v "${previous_dir}:/work" -w /work \
  "ghcr.io/publira/publiractl:${previous}" env generate > /dev/null
env_file="${previous_dir}/.env"
set_env "${env_file}" PUBLIRA_EDGE_HTTP_PORT "${edge_port}"
set_env "${env_file}" PUBLIRA_EDGE_HTTPS_PORT "${edge_https_port}"
set_env "${env_file}" PUBLIRA_EDGE_SITE_HOSTS "localhost other.localhost comics.localhost"
set_env "${env_file}" PUBLIRA_EDGE_ADMIN_HOSTS "admin.localhost admin.other.localhost admin.comics.localhost"
set_env "${env_file}" PUBLIRA_TENANT_URL_SCHEME http

log "setting ${from} up"
printf 'smoke' | in_dir "${previous_dir}" run --rm -T setup --non-interactive \
  --default-locale en \
  --host smtp.invalid --port 587 --encryption starttls --username smoke --smtp-password-stdin --from-address no-reply@comics.localhost \
  --tenant-name "Smoke Comics" --domain "comics.localhost:${edge_port}" \
  --admin-email owner@comics.localhost --admin-name Owner --generate-admin-password > /dev/null

psql_in() {
  in_dir "${previous_dir}" exec -T postgres psql -U postgres -d publira -v ON_ERROR_STOP=1 -qtA "$@"
}

# The rows the development seed writes in its transaction, which leaves out
# what the install already has: the guard that refuses a database holding a
# tenant it did not seed, and the roles and passwords `db roles` keeps.
log "seeding the development data of ${from}"
sed -n '/^BEGIN;$/,/^COMMIT;$/p' "${seeds}/dev.sql" > "${seeds}/upgrade-smoke.sql"
grep -q '^COMMIT;$' "${seeds}/upgrade-smoke.sql" || fail "the dev.sql of ${from} has no transaction to take the rows from"
docker cp -q "${seeds}" "$(in_dir "${previous_dir}" ps -q postgres):/tmp/seeds"
psql_in -v "tenant_port=${edge_port}" -f /tmp/seeds/upgrade-smoke.sql > /dev/null
psql_in -v "tenant_port=${edge_port}" -f /tmp/seeds/scenarios/010_multi_tenant.sql > /dev/null

# The images the seed's rows name, at the keys they name: a key is
# `<prefix>/seed/<path>`, and `<path>` is where the file sits under
# db/seeds/objects, as the release's `pnpm seed:storage` uploads them.
prefix="$(psql_in -c "SELECT split_part(object_key, '/seed/', 1) FROM episode_image_variants WHERE object_key LIKE '%/seed/%' LIMIT 1")"
[[ -n "${prefix}" ]] || fail "the seed of ${from} names no episode page"
uploaded=0
while IFS= read -r -d '' file; do
  relative="${file#"${seeds}/objects/"}"
  # shellcheck disable=SC2016 # expanded inside the container
  in_dir "${previous_dir}" exec -T -e "KEY=${prefix}/seed/${relative}" rustfs sh -c \
    'curl -fsS -X PUT --aws-sigv4 aws:amz:us-east-1:s3 --user "$RUSTFS_ACCESS_KEY:$RUSTFS_SECRET_KEY" -H "Content-Type: image/jpeg" --data-binary @- "http://localhost:9000/publira/${KEY}"' \
    < "${file}" > /dev/null
  uploaded=$((uploaded + 1))
done < <(find "${seeds}/objects" -type f -name '*.jpg' -print0)
log "uploaded ${uploaded} seed images"

log "starting ${from}"
in_dir "${previous_dir}" up -d

# --- What every step checks ----------------------------------------------------

# Waits until each long-lived process runs, with no restart, and each Publira
# process passes its healthcheck; the proxy has none.
wait_healthy() {
  local dir="$1" service deadline health state restarts want
  local services=(server web-storefront web-admin proxy)
  [ -z "$(in_dir "${dir}" ps --all -q image-processor 2> /dev/null)" ] || services+=(image-processor)
  for service in "${services[@]}"; do
    deadline=$((SECONDS + timeout))
    while health="$(in_dir "${dir}" ps --all --format '{{.Health}}' "${service}")" &&
      [ "${health}" != healthy ] && [ "${service}" != proxy ] && [ "${SECONDS}" -lt "${deadline}" ]; do
      sleep 2
    done
    state="$(in_dir "${dir}" ps --all --format '{{.State}}' "${service}")"
    restarts="$(docker inspect --format '{{.RestartCount}}' "$(in_dir "${dir}" ps --all -q "${service}")")"
    want=healthy
    [ "${service}" = proxy ] && want=""
    if [ "${state}" != running ] || [ "${health}" != "${want}" ] || [ "${restarts}" != 0 ]; then
      fail "${service} is ${state}${health:+ (${health})} after ${restarts} restarts"
    fi
  done
}

# Prints the image each Publira process runs, for the log of the step.
images_of() {
  local dir="$1"
  in_dir "${dir}" ps --format '{{.Service}}={{.Image}}' server web-storefront web-admin | paste -sd ' ' -
}

# The worker hosted in `server` claims an entry that removes the notifications
# of an episode, here one that does not exist so there is nothing to remove. The
# worker of either release handles that type.
expect_outbox_drained() {
  local dir="$1" step="$2" id event_status="" deadline
  id="$(in_dir "${dir}" exec -T postgres psql -U postgres -d publira -v ON_ERROR_STOP=1 -qtA -c "
    INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key)
    SELECT gen_random_uuid(), id, 'episode_notifications_removal',
      jsonb_build_object('tenant_id', id, 'episode_id', 'upgrade-smoke-${step}'), 'upgrade-smoke-${step}'
    FROM tenants ORDER BY id LIMIT 1
    RETURNING id")"
  deadline=$((SECONDS + timeout))
  while [ "${SECONDS}" -lt "${deadline}" ]; do
    event_status="$(in_dir "${dir}" exec -T postgres psql -U postgres -d publira -qtA -c "SELECT status FROM outbox_events WHERE id = '${id}'")"
    [ "${event_status}" = "done" ] && return 0
    sleep 2
  done
  fail "the episode_notifications_removal entry of ${step} is ${event_status:-missing}, want done"
}

# Runs the `upgrade` Playwright group against the install, as the step named,
# expecting the records the steps in `kept` wrote, a comma-separated list.
steps_done=()
check() {
  local dir="$1" step="$2" kept="$3"
  log "=== ${step}: $(images_of "${dir}") ==="
  wait_healthy "${dir}"
  expect_outbox_drained "${dir}" "${step}"
  (
    cd e2e &&
      PUBLIRA_E2E_GROUP=upgrade \
        PUBLIRA_E2E_WEB_STOREFRONT_BASE_URL="http://localhost:${edge_port}" \
        PUBLIRA_E2E_UPGRADE_STEP="${step}" \
        PUBLIRA_E2E_UPGRADE_KEPT="${kept}" \
        PUBLIRA_E2E_RUN_DIR="${work}/e2e" \
        pnpm exec playwright test --output "test-results/upgrade-${step}"
  )
  steps_done+=("${step}")
  log "ok: ${step}"
}
joined() {
  local IFS=,
  echo "$*"
}

check "${previous_dir}" previous ""

# --- The upgrade, with the published processes still serving -------------------

# Step 1 of the page: the new release in a directory of its own, with the
# .env of the install, every variable the new release adds, and the images it
# runs. A variable the new release adds takes the value `env generate` gives a
# new install, which is how a secret it adds gets one.
log "unpacking the candidate's Compose install"
mkdir -p "$(dirname "${candidate_dir}")"
tar -C "$(dirname "${candidate_dir}")" -xzf "$(bash scripts/package-deploy.sh "${candidate}" "${work}/candidate")"
docker run --rm --user "$(id -u):$(id -g)" -v "${candidate_dir}:/work" -w /work \
  publira/publiractl:local env generate --output .env.generated > /dev/null
cp -p "${env_file}" "${candidate_dir}/.env"
while IFS= read -r line; do
  name="${line%%=*}"
  if ! grep -q "^${name}=" "${candidate_dir}/.env"; then
    log "the candidate adds ${name}"
    grep "^${name}=" "${candidate_dir}/.env.generated" >> "${candidate_dir}/.env"
  fi
done < <(grep -E '^[A-Z][A-Z0-9_]*=' "${candidate_dir}/.env.example")
rm "${candidate_dir}/.env.generated"
set_env "${candidate_dir}/.env" PUBLIRA_IMAGE_REGISTRY publira
set_env "${candidate_dir}/.env" PUBLIRA_IMAGE_TAG local

cd "${candidate_dir}"
log "backing up the database"
# quoted by docs/en/2-deployments/8-upgrading.md
docker compose exec -T postgres pg_dump -U postgres --format=custom publira > publira-before-upgrade.dump
# end of quote

log "migrating"
# quoted by docs/en/2-deployments/8-upgrading.md
docker compose run --rm publiractl db migrate
docker compose run --rm publiractl db roles
# end of quote
cd "${repo_root}"
check "${candidate_dir}" migrated "$(joined "${steps_done[@]}")"

# Step 5 of the page replaces every process at once; an orchestrator replaces
# them one by one, in either order, and may roll one back. Each order, and the
# rollback, is a step of its own here.
in_dir "${candidate_dir}" up -d --no-deps web-storefront web-admin
check "${candidate_dir}" web-apps-first "$(joined "${steps_done[@]}")"

in_dir "${previous_dir}" up -d --no-deps web-storefront web-admin
check "${previous_dir}" rolled-back "$(joined "${steps_done[@]}")"

in_dir "${candidate_dir}" up -d --no-deps server
check "${candidate_dir}" server-first "$(joined "${steps_done[@]}")"

cd "${candidate_dir}"
# quoted by docs/en/2-deployments/8-upgrading.md
docker compose up -d --remove-orphans
docker compose ps
# end of quote
cd "${repo_root}"
check "${candidate_dir}" candidate "$(joined "${steps_done[@]}")"

# The images the step above saw delivered came from `server` alone: the .env of
# the published release names no profile, so no optional process was added.
if [[ -n "$(in_dir "${candidate_dir}" ps --all -q image-processor)" ]]; then
  fail "the upgrade started image-processor, which the install's .env does not name"
fi
log "ok: images are delivered without the image processing service"

# The service turned on in the upgraded install. `server` answers a conversion
# the service fails with the original, which the check sees as an image too, so
# its log is what tells the two apart. That a conversion goes through the
# service at all is `pnpm smoke:deploy`'s to check.
set_env "${candidate_dir}/.env" COMPOSE_PROFILES image-processor
set_env "${candidate_dir}/.env" PUBLIRA_IMAGE_PROCESSOR_URL http://image-processor:8090
in_dir "${candidate_dir}" up -d
check "${candidate_dir}" image-processor "$(joined "${steps_done[@]}")"
if failures="$(in_dir "${candidate_dir}" logs --no-color server | grep 'level=ERROR.*the image processing service')"; then
  echo "${failures}" >&2
  fail "server logged a failure of the image processing service"
fi
log "ok: images are delivered with the image processing service turned on"

version="$(in_dir "${candidate_dir}" run --rm publiractl db version)"
migrations=(db/migrations/*.up.sql)
newest="${migrations[-1]##*/}"
newest="${newest%%_*}"
if [[ "$(paste -sd ' ' <<< "${version}")" != "version ${newest} dirty false" ]]; then
  fail "db version reports $(paste -sd ' ' <<< "${version}"), want version ${newest}, not dirty"
fi
log "ok: db version reports ${newest}, not dirty"

# --- Going back to the release it ran -----------------------------------------

# "To go back to the release you ran", from the backup taken before the
# migrations: every record written after it is gone, and the published release
# serves the rest again.
log "going back to ${from}"
in_dir "${candidate_dir}" stop server web-storefront web-admin
in_dir "${candidate_dir}" exec -T postgres psql -U postgres -d postgres -q -c 'DROP DATABASE publira' -c 'CREATE DATABASE publira'
in_dir "${candidate_dir}" exec -T postgres pg_restore -U postgres -d publira < "${candidate_dir}/publira-before-upgrade.dump"
in_dir "${previous_dir}" up -d --remove-orphans
check "${previous_dir}" restored previous

log "=== ${from} upgrades to this checkout and back ==="
