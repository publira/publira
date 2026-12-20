#!/usr/bin/env bash
# Start/stop only the email-renderer process.
#
# The worker renders every mail it sends through this service, so a stack
# without it delivers nothing: the worker retries until the event dead-letters.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_EMAIL_RENDERER_READY_TIMEOUT_SEC:-60}"

email_renderer_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_EMAIL_RENDERER_PORT}"
}

email_renderer_is_ready() {
  curl -sS --max-time 3 "$(email_renderer_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_email_renderer() {
  ensure_run_dirs

  if email_renderer_is_ready; then
    e2e_log "email-renderer already running"
    return 0
  fi

  local app_dir="${REPO_ROOT}/apps/email-renderer"
  local entry="${app_dir}/dist/index.mjs"
  if [[ ! -f "${entry}" ]]; then
    e2e_err "email-renderer build missing (${entry}); run: pnpm build --filter @publira/email-renderer"
    exit 1
  fi

  e2e_log "starting email-renderer (:${PUBLIRA_E2E_EMAIL_RENDERER_PORT})"
  start_process_group "email-renderer" "${app_dir}" "${LOG_DIR}/email-renderer.log" \
    env \
    PUBLIRA_EMAIL_RENDERER_HOST="127.0.0.1" \
    PORT="${PUBLIRA_E2E_EMAIL_RENDERER_PORT}" \
    node dist/index.mjs
}

wait_email_renderer_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if email_renderer_is_ready; then
      e2e_log "ready: email-renderer"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "email-renderer did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_email_renderer
    ;;
  start-wait)
    start_email_renderer
    wait_email_renderer_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "email-renderer"
    ;;
  *)
    e2e_err "usage: email-renderer.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
