#!/usr/bin/env bash
# Start the stack's containers: every service, or only the ones named.
#   up.sh [service...]
# A run that does not use one leaves it out rather than waiting for it. The
# mobile suite, which drives no web app, starts neither traefik nor the services
# built rather than pulled, the browser and the emulators.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# Before the lease is taken: the way out of a refusal is another port, which
# names another run directory, and the lease would refuse that one in turn.
require_free_host_service_ports "$@"
ensure_run_dirs
acquire_e2e_lock

# The backend addresses this run's edge uses. compose.yaml mounts the
# repository's infra/proxy/traefik/dynamic and lays this file over the
# services.yaml in it, so the routers are the ones every environment runs and
# only the addresses are written here — the ports are overridable
# (PUBLIRA_E2E_WEB_STOREFRONT_PORT and the rest) and a file provider substitutes
# no variables of its own.
#
# `localhost` rather than a literal address: web-storefront is started with
# HOSTNAME=localhost and Next resolves that to ::1 alone, while publira server
# binds every address. Only a name covers both, and it keeps working when
# PUBLIRA_E2E_WEB_BIND_HOST moves web-storefront to an IPv4 address instead.
e2e_log "writing traefik services to ${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}/services.yaml"
cat > "${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}/services.yaml" << EOF
http:
  services:
    web-storefront:
      loadBalancer:
        servers:
          - url: "http://localhost:${PUBLIRA_E2E_WEB_STOREFRONT_PORT}"
    web-admin:
      loadBalancer:
        servers:
          - url: "http://localhost:${PUBLIRA_E2E_WEB_ADMIN_PORT}"
    web-platform:
      loadBalancer:
        servers:
          - url: "http://localhost:${PUBLIRA_E2E_WEB_PLATFORM_PORT}"
    api:
      loadBalancer:
        servers:
          - url: "http://localhost:${PUBLIRA_E2E_PUBLIC_API_PORT}"
EOF

# The routers as the repository writes them, with every request-rate allowance
# raised past anything the suite sends. Every spec reaches the edge from
# loopback, so the specs running at one moment would share one client's
# allowance and refuse each other at random; `pnpm e2e:routing` is what holds
# the allowances themselves to infra/proxy/README.md.
routes="${REPO_ROOT}/infra/proxy/traefik/dynamic/routes.yaml"
unlimited='"average" 1000000 "burst" 1000000'
e2e_log "writing traefik routes with the request-rate allowances raised to ${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}/routes.yaml"
sed -E "s/\"average\" [0-9]+ \"burst\" [0-9]+/${unlimited}/g" "${routes}" > "${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}/routes.yaml"
# An allowance written in any other shape would be left as it is, so every one
# routes.yaml names has to have come out raised.
allowances="$(grep -oE '"average" [0-9]+' "${routes}" | wc -l)"
raised="$(grep -oF "${unlimited}" "${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}/routes.yaml" | wc -l)"
if [[ "${allowances}" -eq 0 || "${raised}" -ne "${allowances}" ]]; then
  e2e_err "raised ${raised} of the ${allowances} allowances in ${routes}; update up.sh to match how it writes them"
  exit 1
fi

# The hosts the edge routes, written once in src/tenant-hosts.ts. Read only when
# this run starts the edge: the mobile suite's CI job sets up no Node.js.
if (($# == 0)) || [[ " $* " == *" traefik "* ]]; then
  PUBLIRA_E2E_EDGE_SITE_HOSTS="$(node "${PUBLIRA_E2E_SCRIPTS_DIR}/edge-hosts.ts" site)"
  PUBLIRA_E2E_EDGE_ADMIN_HOSTS="$(node "${PUBLIRA_E2E_SCRIPTS_DIR}/edge-hosts.ts" admin)"
  export PUBLIRA_E2E_EDGE_SITE_HOSTS PUBLIRA_E2E_EDGE_ADMIN_HOSTS
fi

# The App Store emulator reads the chain as it starts.
ensure_app_store_chain

# Fetched ahead of `up`, so that a registry failing one request is asked again
# while a service that does not become healthy still fails the first time.
# `missing` keeps a run whose images are present off the registry.
e2e_retry "pull the stack's images" compose pull --policy missing --ignore-buildable "$@"
# On every run, so an edit to browser/Dockerfile or to an emulator reaches the
# running container. CI builds the emulators once for all of its E2E jobs, and
# a job that loaded those images leaves them as they are.
built=()
while read -r service; do
  if [[ "${PUBLIRA_E2E_PREBUILT_EMULATORS:-0}" != "1" || " ${E2E_EMULATOR_NAMES[*]} " != *" ${service} "* ]]; then
    built+=("${service}")
  fi
done < <(if (($# > 0)); then printf '%s\n' "$@"; else compose config --services; fi)
# Given no service, `compose build` builds every one of them.
if ((${#built[@]} > 0)); then
  e2e_retry "build the stack's images" compose build "${built[@]}"
fi

e2e_log "starting compose project ${COMPOSE_PROJECT_NAME}${*:+ (${*})}"
if ! compose up -d --wait "$@"; then
  e2e_err "the stack did not become healthy; the last lines of its logs:"
  compose logs --no-color --tail 40 "$@" >&2 || true
  exit 1
fi
e2e_log "compose dependencies are up"
