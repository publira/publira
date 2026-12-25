#!/usr/bin/env bash
# Start/stop only the image processing service.
#
# A host process, unlike the server: Cargo links every codec into the binary
# from a pinned source, so no library of the host decides what an image is
# converted to. `tests/image-processor.spec.ts` holds the bytes to that.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

READY_TIMEOUT_SEC="${PUBLIRA_E2E_IMAGE_PROCESSOR_READY_TIMEOUT_SEC:-60}"

image_processor_readyz_url() {
  printf 'http://127.0.0.1:%s/readyz' "${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}"
}

image_processor_is_ready() {
  curl -sS --max-time 3 "$(image_processor_readyz_url)" 2> /dev/null |
    grep '"status"[[:space:]]*:[[:space:]]*"ok"' > /dev/null
}

start_image_processor() {
  ensure_run_dirs

  if image_processor_is_ready; then
    e2e_log "image-processor already running"
    return 0
  fi

  local bin="${REPO_ROOT}/image-server/target/release/publira-image-processor"
  if [[ ! -x "${bin}" ]]; then
    e2e_err "publira-image-processor binary not found at ${bin}; run: pnpm build:image-server"
    exit 1
  fi

  e2e_log "starting image-processor (:${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT})"
  start_process_group "image-processor" "${REPO_ROOT}/image-server" "${LOG_DIR}/image-processor.log" \
    env \
    PUBLIRA_IMAGE_PROCESSOR_ADDR="127.0.0.1:${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}" \
    "${bin}"
}

wait_image_processor_ready() {
  local deadline=$((SECONDS + READY_TIMEOUT_SEC))
  while ((SECONDS < deadline)); do
    if image_processor_is_ready; then
      e2e_log "ready: image-processor"
      return 0
    fi
    sleep 0.5
  done
  e2e_err "image-processor did not become ready within ${READY_TIMEOUT_SEC}s"
  exit 1
}

case "${1:-}" in
  start)
    start_image_processor
    ;;
  start-wait)
    start_image_processor
    wait_image_processor_ready
    ;;
  stop)
    ensure_run_dirs
    stop_pid_file "image-processor"
    ;;
  *)
    e2e_err "usage: image-processor.sh <start|start-wait|stop>"
    exit 2
    ;;
esac
