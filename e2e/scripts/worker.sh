#!/usr/bin/env bash
# Start/stop the background worker, which also runs the three periodic jobs
# that promote due episodes, apply free window boundaries, and roll tenant days.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_WORKER_READY_TIMEOUT_SEC:-60}"

worker_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_WORKER_PORT}"
}

worker_is_ready() {
  curl -sS --max-time 3 "$(worker_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_worker() {
  ensure_run_dirs
  ensure_store_keys

  if worker_is_ready; then
    e2e_log "worker already running"
    return 0
  fi

  local bin="${REPO_ROOT}/server/bin/publira"
  if [[ ! -x "${bin}" ]]; then
    e2e_err "publira binary not found at ${bin}; run: pnpm build:server"
    exit 1
  fi

  e2e_log "starting worker (addr :${PUBLIRA_E2E_WORKER_PORT}, ticker intervals ${PUBLIRA_E2E_PUBLISH_EPISODES_INTERVAL_SEC}s/${PUBLIRA_E2E_FREE_WINDOW_INTERVAL_SEC}s/${PUBLIRA_E2E_TENANT_DAY_INTERVAL_SEC}s/${PUBLIRA_E2E_FREE_AFTER_INTERVAL_SEC}s)"
  start_process_group "worker" "${REPO_ROOT}/server" "${LOG_DIR}/worker.log" \
    env \
    PUBLIRA_WORKER_DB_URL="${PUBLIRA_WORKER_DB_URL}" \
    PUBLIRA_TICKER_DB_URL="${PUBLIRA_TICKER_DB_URL}" \
    PUBLIRA_CONTENT_STATS_DB_URL="${PUBLIRA_CONTENT_STATS_DB_URL}" \
    PUBLIRA_WORKER_ADDR=":${PUBLIRA_E2E_WORKER_PORT}" \
    PUBLIRA_EMAIL_RENDERER_URL="${PUBLIRA_EMAIL_RENDERER_URL}" \
    PUBLIRA_PLATFORM_APP_URL="${PUBLIRA_PLATFORM_APP_URL}" \
    PUBLIRA_TENANT_URL_SCHEME="${PUBLIRA_TENANT_URL_SCHEME}" \
    PUBLIRA_STRIPE_API_URL="${PUBLIRA_STRIPE_API_URL}" \
    PUBLIRA_PAIDY_API_URL="${PUBLIRA_PAIDY_API_URL}" \
    PUBLIRA_PAYJP_API_URL="${PUBLIRA_PAYJP_API_URL}" \
    PUBLIRA_PAYPAY_API_URL="${PUBLIRA_PAYPAY_API_URL}" \
    PUBLIRA_APP_STORE_API_URL="${PUBLIRA_APP_STORE_API_URL}" \
    PUBLIRA_APP_STORE_ROOT_CERT_FILE="${PUBLIRA_APP_STORE_ROOT_CERT_FILE}" \
    PUBLIRA_GOOGLE_PLAY_API_URL="${PUBLIRA_GOOGLE_PLAY_API_URL}" \
    PUBLIRA_GOOGLE_PLAY_TOKEN_URL="${PUBLIRA_GOOGLE_PLAY_TOKEN_URL}" \
    PUBLIRA_WEBHOOK_ALLOWED_ADDRESSES="127.0.0.1" \
    PUBLIRA_SMTP_ALLOWED_ADDRESSES="127.0.0.1" \
    SSL_CERT_FILE="${PUBLIRA_E2E_RUN_DIR}/webhook-receiver-cert.pem" \
    PUBLIRA_AUTH_JWT_SECRET="${PUBLIRA_AUTH_JWT_SECRET}" \
    PUBLIRA_SECRET_ENCRYPTION_KEYS="${PUBLIRA_SECRET_ENCRYPTION_KEYS}" \
    PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID="${PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID}" \
    PUBLIRA_PUBLISH_INTERVAL_SECONDS="${PUBLIRA_E2E_PUBLISH_EPISODES_INTERVAL_SEC}" \
    PUBLIRA_FREE_WINDOW_INTERVAL_SECONDS="${PUBLIRA_E2E_FREE_WINDOW_INTERVAL_SEC}" \
    PUBLIRA_TENANT_DAY_INTERVAL_SECONDS="${PUBLIRA_E2E_TENANT_DAY_INTERVAL_SEC}" \
    PUBLIRA_FREE_AFTER_INTERVAL_SECONDS="${PUBLIRA_E2E_FREE_AFTER_INTERVAL_SEC}" \
    PUBLIRA_REVALIDATE_TOKEN="${PUBLIRA_REVALIDATE_TOKEN}" \
    PUBLIRA_WEB_STOREFRONT_INTERNAL_URL="${PUBLIRA_WEB_STOREFRONT_INTERNAL_URL}" \
    PUBLIRA_WEB_ADMIN_INTERNAL_URL="${PUBLIRA_WEB_ADMIN_INTERNAL_URL}" \
    PUBLIRA_WEB_PLATFORM_INTERNAL_URL="${PUBLIRA_WEB_PLATFORM_INTERNAL_URL}" \
    AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID}" \
    AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY}" \
    "${bin}" worker
}

wait_worker_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if worker_is_ready; then
      e2e_log "ready: worker"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "worker did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_worker
    ;;
  start-wait)
    start_worker
    wait_worker_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "worker"
    ;;
  *)
    e2e_err "usage: worker.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
