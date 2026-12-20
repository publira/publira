#!/usr/bin/env bash
# Start/stop only the stores process, the stand-in for the App Store and Google
# Play that stores.ts describes.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_STORES_READY_TIMEOUT_SEC:-60}"

stores_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_STORES_PORT}"
}

stores_is_ready() {
  curl -sS --max-time 3 "$(stores_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_stores() {
  ensure_run_dirs
  ensure_store_keys

  if stores_is_ready; then
    e2e_log "stores already running"
    return 0
  fi

  e2e_log "starting stores (:${PUBLIRA_E2E_STORES_PORT})"
  start_process_group "stores" "${PUBLIRA_E2E_DIR}" "${LOG_DIR}/stores.log" \
    env \
    PUBLIRA_E2E_STORES_PORT="${PUBLIRA_E2E_STORES_PORT}" \
    PUBLIRA_E2E_STORES_DIR="${PUBLIRA_E2E_STORES_DIR}" \
    node scripts/stores.ts
}

wait_stores_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if stores_is_ready; then
      e2e_log "ready: stores"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "stores did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_stores
    ;;
  start-wait)
    start_stores
    wait_stores_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "stores"
    ;;
  *)
    e2e_err "usage: stores.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
