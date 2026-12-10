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
    grep -q '"status"[[:space:]]*:[[:space:]]*"ok"'
}

# The chain the stand-in signs App Store payloads with, of the shape Apple's
# is: a root, an intermediate carrying the marker extension of Apple's
# Worldwide Developer Relations CA - G6, and a leaf carrying the receipt
# signer's. Beside it, the RSA key a Pub/Sub push's token is signed with.
# publira server reads the root when it starts, so the files are written once
# for the run directory and kept: a restarted stand-in signs with the chain the
# running server trusts.
ensure_store_keys() {
  local dir="${PUBLIRA_E2E_STORES_DIR}"
  if [[ -s "${dir}/root.pem" && -s "${dir}/push-key.pem" ]]; then
    return 0
  fi

  mkdir -p "${dir}"
  local work
  work="$(mktemp -d)"
  local ec=(genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256)

  openssl "${ec[@]}" -out "${work}/root-key.pem" 2> /dev/null
  openssl req -x509 -new -key "${work}/root-key.pem" -days 3650 \
    -subj "/CN=Publira E2E App Store Root CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "${dir}/root.pem" 2> /dev/null

  openssl "${ec[@]}" -out "${work}/intermediate-key.pem" 2> /dev/null
  openssl req -new -key "${work}/intermediate-key.pem" \
    -subj "/CN=Publira E2E App Store Intermediate CA" \
    -out "${work}/intermediate.csr" 2> /dev/null
  printf '%s\n' \
    "basicConstraints=critical,CA:TRUE" \
    "keyUsage=critical,keyCertSign,cRLSign" \
    "1.2.840.113635.100.6.2.1=DER:05:00" > "${work}/intermediate.ext"
  openssl x509 -req -in "${work}/intermediate.csr" -days 3650 \
    -CA "${dir}/root.pem" -CAkey "${work}/root-key.pem" -set_serial 2 \
    -extfile "${work}/intermediate.ext" \
    -out "${dir}/intermediate.pem" 2> /dev/null

  openssl "${ec[@]}" -out "${dir}/leaf-key.pem" 2> /dev/null
  openssl req -new -key "${dir}/leaf-key.pem" \
    -subj "/CN=Publira E2E App Store Receipt Signer" \
    -out "${work}/leaf.csr" 2> /dev/null
  printf '%s\n' \
    "keyUsage=critical,digitalSignature" \
    "1.2.840.113635.100.6.11.1=DER:05:00" > "${work}/leaf.ext"
  openssl x509 -req -in "${work}/leaf.csr" -days 3650 \
    -CA "${dir}/intermediate.pem" -CAkey "${work}/intermediate-key.pem" \
    -set_serial 3 -extfile "${work}/leaf.ext" \
    -out "${dir}/leaf.pem" 2> /dev/null

  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
    -out "${dir}/push-key.pem" 2> /dev/null

  rm -rf "${work}"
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
