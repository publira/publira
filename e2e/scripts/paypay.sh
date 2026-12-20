#!/usr/bin/env bash
# Start/stop only the paypay process, the stand-in for PayPay's Open Payment
# API, its payment page, and its notifications that paypay.ts describes.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_PAYPAY_READY_TIMEOUT_SEC:-60}"

paypay_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_PAYPAY_PORT}"
}

paypay_is_ready() {
  curl -sS --max-time 3 "$(paypay_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_paypay() {
  ensure_run_dirs

  if paypay_is_ready; then
    e2e_log "paypay already running"
    return 0
  fi

  e2e_log "starting paypay (:${PUBLIRA_E2E_PAYPAY_PORT})"
  start_process_group "paypay" "${PUBLIRA_E2E_DIR}" "${LOG_DIR}/paypay.log" \
    env \
    PUBLIRA_E2E_PAYPAY_PORT="${PUBLIRA_E2E_PAYPAY_PORT}" \
    node scripts/paypay.ts
}

wait_paypay_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if paypay_is_ready; then
      e2e_log "ready: paypay"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "paypay did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_paypay
    ;;
  start-wait)
    start_paypay
    wait_paypay_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "paypay"
    ;;
  *)
    e2e_err "usage: paypay.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
