#!/usr/bin/env bash
# Start/stop only the server process, the one that answers the API and the
# images on one port: `/rpc` and `/images` reach it as they are, and
# the Next.js apps dial its `/rpc` directly.
#
# start-apps.sh uses it for the normal lifecycle; the outage scenarios
# (e2e/src/server.ts) use it to take the backend down mid-run and bring it
# back, so each app's behaviour with an unreachable backend is observable. One
# process carries all three Connect namespaces and the image delivery, so
# stopping it takes the tenant and platform consoles down with the tenant site
# — which is why the specs that do it run one after another rather than beside
# each other.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_API_READY_TIMEOUT_SEC:-60}"

server_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_PUBLIC_API_PORT}"
}

server_is_ready() {
  curl -sS --max-time 3 "$(server_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_server() {
  ensure_run_dirs
  ensure_app_store_chain

  # Idempotent: the outage scenario may restore the server before its afterAll.
  if server_is_ready; then
    e2e_log "server already running"
    return 0
  fi

  local bin="${REPO_ROOT}/server/bin/publira"
  if [[ ! -x "${bin}" ]]; then
    e2e_err "publira binary not found at ${bin}; run: pnpm build:server"
    exit 1
  fi

  # Every other setting the server reads, lib.sh has already exported.
  #
  # The tenants' own SMTP settings point at Mailpit on the loopback address,
  # which a tenant's connection test reaches only once it is allowed. The
  # disposable email domain list db-setup.sh names in the policy is served by a
  # stand-in on the loopback address too.
  #
  # PUBLIRA_E2E_WITHOUT_IMAGE_PROCESSOR starts it as an install without the
  # image processing service does, for admin.page-delivery.outage.spec.ts.
  local image_processor_url="${PUBLIRA_IMAGE_PROCESSOR_URL}"
  if [[ -n "${PUBLIRA_E2E_WITHOUT_IMAGE_PROCESSOR:-}" ]]; then
    image_processor_url=""
  fi

  e2e_log "starting server (:${PUBLIRA_E2E_PUBLIC_API_PORT})"
  start_process_group "server" "${REPO_ROOT}/server" "${LOG_DIR}/server.log" \
    env \
    PUBLIRA_PUBLIC_API_ADDR=":${PUBLIRA_E2E_PUBLIC_API_PORT}" \
    PUBLIRA_IMAGE_PROCESSOR_URL="${image_processor_url}" \
    PUBLIRA_SMTP_ALLOWED_ADDRESSES="127.0.0.1" \
    PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES="127.0.0.1" \
    "${bin}" server
}

wait_server_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if server_is_ready; then
      e2e_log "ready: server"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "server did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

wait_server_stopped() {
  local deadline=$((SECONDS + 30))
  while ((SECONDS < deadline)); do
    if ! server_is_ready; then
      return 0
    fi
    sleep 0.2
  done
  e2e_err "server still answering /readyz after stop"
  exit 1
}

case "${1:-}" in
  start)
    start_server
    ;;
  start-wait)
    start_server
    wait_server_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "server"
    wait_server_stopped
    ;;
  *)
    e2e_err "usage: server.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
