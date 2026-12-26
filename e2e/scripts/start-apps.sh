#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

ensure_run_dirs
acquire_e2e_lock

# Avoid double-starts leaving orphan processes.
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/stop-apps.sh" || true

start_web_app() {
  local app_name="$1"
  local app_port="$2"
  local bind_host="$3"
  local cache_app="$4"

  local app_dir="${REPO_ROOT}/apps/${app_name}"
  local standalone_server="${app_dir}/.next/standalone/apps/${app_name}/server.js"
  if [[ ! -f "${standalone_server}" ]]; then
    e2e_err "${app_name} standalone build missing (${standalone_server}); run: pnpm build --filter @publira/${app_name}"
    exit 1
  fi

  # Standalone server expects static assets next to the server bundle.
  local standalone_app_dir
  standalone_app_dir="$(dirname "${standalone_server}")"
  mkdir -p "${standalone_app_dir}/.next"
  if [[ -d "${app_dir}/.next/static" ]]; then
    rm -rf "${standalone_app_dir}/.next/static"
    cp -a "${app_dir}/.next/static" "${standalone_app_dir}/.next/static"
  fi
  if [[ -d "${app_dir}/public" ]]; then
    rm -rf "${standalone_app_dir}/public"
    cp -a "${app_dir}/public" "${standalone_app_dir}/public"
  fi

  if e2e_port_is_listening "${app_port}"; then
    e2e_err "port ${app_port} is already in use; free it or override PUBLIRA_E2E_*_PORT"
    exit 1
  fi

  local web_mode="${PUBLIRA_E2E_WEB_MODE:-start}"
  e2e_log "starting ${app_name} (mode=${web_mode}, host=${bind_host}, port ${app_port})"

  local run_dir command
  if [[ "${web_mode}" == "dev" ]]; then
    run_dir="${app_dir}"
    command=(pnpm exec next dev --port "${app_port}" --hostname "${bind_host}")
  else
    run_dir="${standalone_app_dir}"
    command=(node server.js)
  fi
  # Only the consoles call the server with a credential of their own, each
  # with its own.
  local web_service_token="" platform_service_token=""
  case "${app_name}" in
    web-admin) web_service_token="${PUBLIRA_WEB_SERVICE_TOKEN}" ;;
    web-platform) platform_service_token="${PUBLIRA_PLATFORM_SERVICE_TOKEN}" ;;
  esac
  : > "${LOG_DIR}/${app_name}.log"
  # KEEP_ALIVE_TIMEOUT is the value infra/docker/web/Dockerfile sets, since the
  # apps run here outside the image and behind an edge all the same.
  start_process_group "${app_name}" "${run_dir}" "${LOG_DIR}/${app_name}.log" \
    env \
    PORT="${app_port}" \
    HOSTNAME="${bind_host}" \
    KEEP_ALIVE_TIMEOUT="125000" \
    PUBLIRA_AUTH_SECRET="${PUBLIRA_AUTH_SECRET}" \
    PUBLIRA_REDIS_URL="${PUBLIRA_REDIS_URL}" \
    PUBLIRA_REVALIDATE_TOKEN="${PUBLIRA_REVALIDATE_TOKEN}" \
    PUBLIRA_WEB_SERVICE_TOKEN="${web_service_token}" \
    PUBLIRA_PLATFORM_SERVICE_TOKEN="${platform_service_token}" \
    PNCH_REDIS_URL="${PNCH_REDIS_URL}" \
    PNCH_CACHE_APP="${cache_app}" \
    PUBLIRA_GRPC_URL="${PUBLIRA_GRPC_URL}" \
    PUBLIRA_TENANT_URL_SCHEME="${PUBLIRA_TENANT_URL_SCHEME}" \
    "${command[@]}"
}

for port in \
  "${PUBLIRA_E2E_PUBLIC_API_PORT}" \
  "${PUBLIRA_E2E_WORKER_PORT}" \
  "${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}" \
  "${PUBLIRA_E2E_EMAIL_RENDERER_PORT}" \
  "${PUBLIRA_E2E_SIGN_IN_PROVIDER_PORT}" \
  "${PUBLIRA_E2E_STRIPE_PORT}" \
  "${PUBLIRA_E2E_PAIDY_PORT}" \
  "${PUBLIRA_E2E_PAYJP_PORT}" \
  "${PUBLIRA_E2E_PAYPAY_PORT}" \
  "${PUBLIRA_E2E_STORES_PORT}" \
  "${PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT}" \
  "${PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT}" \
  "${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT}" \
  "${PUBLIRA_E2E_WEB_STOREFRONT_PORT}" \
  "${PUBLIRA_E2E_WEB_ADMIN_PORT}" \
  "${PUBLIRA_E2E_WEB_PLATFORM_PORT}"; do
  if e2e_port_is_listening "${port}"; then
    e2e_err "port ${port} is already in use; free it or override PUBLIRA_E2E_*_PORT"
    exit 1
  fi
done

# Shared with the outage scenario, which restarts the server on its own and
# appends to the same log; truncate here so a run starts from a clean file.
: > "${LOG_DIR}/server.log"
: > "${LOG_DIR}/image-processor.log"
: > "${LOG_DIR}/email-renderer.log"
: > "${LOG_DIR}/worker.log"
: > "${LOG_DIR}/sign-in-provider.log"
: > "${LOG_DIR}/stripe.log"
: > "${LOG_DIR}/paidy.log"
: > "${LOG_DIR}/payjp.log"
: > "${LOG_DIR}/paypay.log"
: > "${LOG_DIR}/stores.log"
: > "${LOG_DIR}/google-tag-gateway.log"
: > "${LOG_DIR}/webhook-receiver.log"

bash "${PUBLIRA_E2E_SCRIPTS_DIR}/sign-in-provider.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/stripe.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/paidy.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/payjp.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/paypay.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/stores.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/google-tag-gateway.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/webhook-receiver.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/image-processor.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/server.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/email-renderer.sh" start
bash "${PUBLIRA_E2E_SCRIPTS_DIR}/worker.sh" start

# Bind hostname must match browser Host so Next internal rewrites are not
# treated as external proxies (127.0.0.1 vs localhost → socket hang up).
start_web_app \
  "web-storefront" \
  "${PUBLIRA_E2E_WEB_STOREFRONT_PORT}" \
  "${PUBLIRA_E2E_WEB_BIND_HOST:-localhost}" \
  "web-storefront"

# web-admin is reached as admin.localhost (seed admin_domain). Chromium resolves
# *.localhost to loopback; the server must bind a hostname that accepts that Host.
start_web_app \
  "web-admin" \
  "${PUBLIRA_E2E_WEB_ADMIN_PORT}" \
  "${PUBLIRA_E2E_WEB_ADMIN_BIND_HOST:-0.0.0.0}" \
  "web-admin"

# web-platform has no tenant Host resolution; bind 0.0.0.0 so platform.localhost
# reaches the process the same way admin.localhost does for web-admin.
start_web_app \
  "web-platform" \
  "${PUBLIRA_E2E_WEB_PLATFORM_PORT}" \
  "${PUBLIRA_E2E_WEB_PLATFORM_BIND_HOST:-0.0.0.0}" \
  "web-platform"

e2e_log "apps started (logs under ${LOG_DIR})"
