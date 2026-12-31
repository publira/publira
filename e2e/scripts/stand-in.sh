#!/usr/bin/env bash
# Start/stop one of the processes E2E_STAND_INS in lib.sh lists.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_STAND_IN_READY_TIMEOUT_SEC:-60}"

usage() {
  e2e_err "usage: stand-in.sh <$(
    IFS='|'
    printf %s "${E2E_STAND_IN_NAMES[*]}"
  )> <start|start-wait|stop>"
  exit 2
}

name="${1:-}"
readyz_url="$(stand_in_readyz_url "${name}")" || usage

stand_in_is_ready() {
  curl -sS --max-time 3 "${readyz_url}" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_stand_in() {
  ensure_run_dirs

  if stand_in_is_ready; then
    e2e_log "${name} already running"
    return 0
  fi

  # Not only for the stand-in that serves each: both are kept once written, and
  # a list of who needs which would name the stand-ins a second time.
  ensure_app_store_chain
  ensure_webhook_receiver_cert

  e2e_log "starting ${name} (${readyz_url})"
  # Its ports and files reach it through what lib.sh exports.
  start_process_group "${name}" "${PUBLIRA_E2E_DIR}" "${LOG_DIR}/${name}.log" \
    node "$(stand_in_entry "${name}")"
}

wait_stand_in_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if stand_in_is_ready; then
      e2e_log "ready: ${name}"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "${name} did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${2:-}" in
  start)
    start_stand_in
    ;;
  start-wait)
    start_stand_in
    wait_stand_in_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "${name}"
    ;;
  *)
    usage
    ;;
esac
