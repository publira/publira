#!/usr/bin/env bash
# Start/stop only the payjp process, the stand-in for PAY.JP's API, its hosted
# checkout page, and its webhook that payjp.ts describes.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_PAYJP_READY_TIMEOUT_SEC:-60}"

payjp_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_PAYJP_PORT}"
}

payjp_is_ready() {
  curl -sS --max-time 3 "$(payjp_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_payjp() {
  ensure_run_dirs

  if payjp_is_ready; then
    e2e_log "payjp already running"
    return 0
  fi

  e2e_log "starting payjp (:${PUBLIRA_E2E_PAYJP_PORT})"
  start_process_group "payjp" "${PUBLIRA_E2E_DIR}" "${LOG_DIR}/payjp.log" \
    env \
    PUBLIRA_E2E_PAYJP_PORT="${PUBLIRA_E2E_PAYJP_PORT}" \
    node scripts/payjp.ts
}

wait_payjp_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if payjp_is_ready; then
      e2e_log "ready: payjp"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "payjp did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_payjp
    ;;
  start-wait)
    start_payjp
    wait_payjp_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "payjp"
    ;;
  *)
    e2e_err "usage: payjp.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
