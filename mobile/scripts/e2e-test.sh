#!/usr/bin/env bash
# Run Flutter integration tests. The public API must already be listening
# when PUBLIRA_LIVE_API=true (the default for this script).
#
# Arguments go to `flutter test` after the script's own, so a run can take
# one group: `e2e-test.sh --plain-name 'live public API'`.
set -euo pipefail

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "${MOBILE_DIR}/.." && pwd)"

# shellcheck source=../../e2e/scripts/lib.sh
source "${REPO_ROOT}/e2e/scripts/lib.sh"
# shellcheck source=app-config.sh
source "${MOBILE_DIR}/scripts/app-config.sh"

ART_DIR="${PUBLIRA_E2E_RUN_DIR:-${MOBILE_DIR}/.run}/artifacts"
mkdir -p "${ART_DIR}"

export PUBLIRA_LIVE_API="${PUBLIRA_LIVE_API:-true}"

device="${PUBLIRA_E2E_MOBILE_DEVICE:-}"
if [[ -z "${device}" ]]; then
  if ! command -v jq > /dev/null 2>&1; then
    e2e_err "jq is not installed; it picks the device when PUBLIRA_E2E_MOBILE_DEVICE is unset"
    exit 1
  fi
  # The Linux desktop is run only when named: it proves less than a phone.
  device="$(
    cd "${MOBILE_DIR}" && flutter devices --machine |
      jq -r 'first(.[] | select(.isSupported) | .id | select(. != null and . != "" and . != "linux"))'
  )"
fi
if [[ -z "${device}" ]]; then
  e2e_err "no Flutter device; start an Android emulator or set PUBLIRA_E2E_MOBILE_DEVICE"
  exit 1
fi

# The device the tests run on decides, not whatever else adb lists.
host_address="$(mobile_device_address "${device}")"
mobile_bind_device_port "${device}" "${PUBLIRA_E2E_PUBLIC_API_PORT}"
export PUBLIRA_BASE_URL="${PUBLIRA_BASE_URL:-http://${host_address}:${PUBLIRA_E2E_PUBLIC_API_PORT}}"
export PUBLIRA_TENANT_HOST="${PUBLIRA_TENANT_HOST:-localhost:${PUBLIRA_E2E_EDGE_PORT}}"

# How many times longer than usual the emulator waits for a package before it
# takes it for one that stopped responding: 30 seconds instead of 5 for input.
readonly EMULATOR_TIMEOUT_MULTIPLIER=6

# The debug build's cold start can keep the main thread busy past Android's
# usual 5 seconds on a loaded runner, and hide_emulator_error_dialogs has an app
# past the limit killed. The limit is raised rather than lifted, with
# `am set-debug-app`, because the integration tests have no timeout of their
# own: Android killing an app that really hangs is what ends its run.
#
# Android reads the multiplier only as its framework starts, so the framework is
# restarted once per boot of the emulator.
raise_emulator_response_limit() {
  local waited
  if [[ "$(adb -s "${device}" shell getprop ro.hw_timeout_multiplier)" == "${EMULATOR_TIMEOUT_MULTIPLIER}" ]]; then
    return 0
  fi
  # A Google Play image has no root to set it with.
  if ! adb -s "${device}" shell su 0 true > /dev/null 2>&1; then
    e2e_err "${device} gives no root access; an app slow to start may be killed as not responding"
    return 0
  fi
  e2e_log "restarting Android on ${device} with ${EMULATOR_TIMEOUT_MULTIPLIER} times the response limit"
  # A setting changed just before, such as the animations CI turns off, is
  # written to disk up to 2 seconds later, and lost if the framework stops first.
  sleep 2
  adb -s "${device}" shell "su 0 stop &&
    su 0 setprop sys.boot_completed 0 &&
    su 0 setprop ro.hw_timeout_multiplier ${EMULATOR_TIMEOUT_MULTIPLIER} &&
    su 0 start"
  for ((waited = 0; waited < 120; waited++)); do
    if [[ "$(adb -s "${device}" shell getprop sys.boot_completed)" == 1 ]]; then
      return 0
    fi
    sleep 1
  done
  e2e_err "Android did not come back on ${device} within 120s of its restart"
  return 1
}

# The error dialog of another package, such as a launcher slow to start on a
# loaded runner, takes the window focus from the app for the rest of the run,
# and Android refuses the clipboard to an app without it. Hidden, the package
# that stays past the raised limit is killed instead, the app under test
# included, which fails the run. The broadcast closes a dialog already on screen.
hide_emulator_error_dialogs() {
  adb -s "${device}" shell settings put global hide_error_dialogs 1
  adb -s "${device}" shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null
}

if [[ "${device}" == emulator-* ]]; then
  raise_emulator_response_limit
  hide_emulator_error_dialogs
fi

# Whether the device gets an HTTP answer from the API port on the host.
device_reaches_api() {
  # Drain the response so adb can finish writing even after the status line.
  adb -s "${device}" shell \
    "printf 'GET / HTTP/1.0\r\n\r\n' | nc -w 3 ${host_address} ${PUBLIRA_E2E_PUBLIC_API_PORT}" \
    2> /dev/null | sed -n '1p' | grep '^HTTP/' > /dev/null
}

# An emulator's Wi-Fi can come up with an address but without the default
# route and DNS server its DHCP lease should carry, and stays that way for the
# whole run. Reconnecting asks for a fresh lease. A device that still cannot
# reach the API is left to the live group, which fails once saying so.
ensure_emulator_reaches_api() {
  local attempt waited
  for attempt in 1 2 3; do
    for ((waited = 0; waited < 20; waited++)); do
      if device_reaches_api; then
        return 0
      fi
      sleep 1
    done
    e2e_err "${device} cannot reach ${host_address}:${PUBLIRA_E2E_PUBLIC_API_PORT}; reconnecting its Wi-Fi (attempt ${attempt})"
    adb -s "${device}" shell ip route show table all > "${ART_DIR}/network-before-reconnect-${attempt}.txt" 2>&1 || true
    adb -s "${device}" shell svc wifi disable || true
    sleep 2
    adb -s "${device}" shell svc wifi enable || true
  done
  device_reaches_api && return 0
  e2e_err "${device} still cannot reach ${host_address}:${PUBLIRA_E2E_PUBLIC_API_PORT}"
}

if [[ "${PUBLIRA_LIVE_API}" == 'true' && "${device}" == emulator-* ]]; then
  ensure_emulator_reaches_api
fi

e2e_log "flutter test integration_test -d ${device} (server=${PUBLIRA_BASE_URL} live=${PUBLIRA_LIVE_API})"

collect_failure_artifacts() {
  e2e_err "collecting mobile E2E artifacts under ${ART_DIR}"
  {
    echo "=== flutter devices ==="
    (cd "${MOBILE_DIR}" && flutter devices) || true
    echo "=== adb devices ==="
    adb devices -l || true
  } > "${ART_DIR}/devices.txt" 2>&1 || true
  local on_adb=false
  if mobile_adb_device "${device}"; then
    on_adb=true
    adb -s "${device}" logcat -d > "${ART_DIR}/logcat.txt" 2> /dev/null || true
    adb -s "${device}" exec-out screencap -p > "${ART_DIR}/emulator.png" 2> /dev/null || true
    adb -s "${device}" pull /sdcard/Documents/publira-integration "${ART_DIR}/screenshots" \
      > /dev/null 2>&1 || true
    # What each thread of a package that stopped responding was doing. Only root
    # reads them.
    adb -s "${device}" shell -T su 0 tar -c -C /data anr > "${ART_DIR}/anr.tar" 2> /dev/null ||
      rm -f "${ART_DIR}/anr.tar"
  fi
  if [[ -n "${linux_tmp}" ]]; then
    cp -R "${linux_tmp}/publira-integration" "${ART_DIR}/screenshots" 2> /dev/null || true
  fi
  # The device only sees that its reads failed. The same read from the host
  # tells a stopped server or a missing seed tenant from a device with no way
  # out, and the device's own view says whether its network ever validated.
  {
    echo "=== GetTenantByDomain from the host ==="
    curl -sS --max-time 10 \
      -H 'content-type: application/json' \
      -H 'connect-protocol-version: 1' \
      --data "{\"domains\":[\"${PUBLIRA_TENANT_HOST}\"]}" \
      "http://127.0.0.1:${PUBLIRA_E2E_PUBLIC_API_PORT}/rpc/publira.v1.DomainService/GetTenantByDomain" || true
    echo
    if [[ "${on_adb}" == true ]]; then
      echo "=== ping ${host_address} from the device ==="
      adb -s "${device}" shell ping -c 3 -W 2 "${host_address}" || true
      echo "=== routes on the device ==="
      adb -s "${device}" shell ip route show table all || true
      echo "=== dumpsys connectivity ==="
      adb -s "${device}" shell dumpsys connectivity || true
    fi
  } > "${ART_DIR}/network.txt" 2>&1 || true
}

# Publira's own identity, whatever another manifest generated before.
(cd "${MOBILE_DIR}" && dart run scripts/app_manifest.dart --generate)

# The desktop build has no display or desktop session here, and writes its
# failure screenshots under the system temp directory, which is this run's own.
runner=()
linux_tmp=''
if [[ "${device}" == linux ]]; then
  linux_tmp="$(mktemp -d)"
  trap 'rm -rf "${linux_tmp}"' EXIT
  export TMPDIR="${linux_tmp}"
  runner=(bash "${MOBILE_DIR}/scripts/linux-session.sh")
fi

set +e
(
  cd "${MOBILE_DIR}"
  "${runner[@]}" flutter test integration_test \
    -d "${device}" \
    --reporter expanded \
    --dart-define="PUBLIRA_LIVE_API=${PUBLIRA_LIVE_API}" \
    --dart-define="PUBLIRA_BASE_URL=${PUBLIRA_BASE_URL}" \
    --dart-define="PUBLIRA_TENANT_HOST=${PUBLIRA_TENANT_HOST}" \
    "$@"
)
status=$?
set -e

if [[ "${status}" -ne 0 ]]; then
  collect_failure_artifacts
fi
exit "${status}"
