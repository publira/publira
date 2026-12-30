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

# How long `flutter test` may print nothing before its run is ended; the
# integration tests have no timeout of their own. A build is silent for as long
# as Gradle downloads and compiles, 211 seconds at most in 90 of CI's passing
# runs. After the build, those runs were never silent for more than 17 seconds.
readonly BUILD_STALL_SECONDS=1200
readonly TEST_STALL_SECONDS="${PUBLIRA_E2E_MOBILE_STALL_SECONDS:-300}"
# Collecting the artifacts asks the same adb that may be what hangs.
readonly COLLECT_SECONDS=180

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
# `am set-debug-app`, because Android writes the traces of an app that stopped
# responding only once it is past the limit. Not every app that hangs is taken
# for one that did: wait_for_flutter_test ends the run of the others.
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

# A run without a stack still tests everything but the live group, which fails
# once saying what it is missing.
if [[ "${PUBLIRA_LIVE_API}" == 'true' ]] && ! bash "${MOBILE_DIR}/scripts/e2e-live-records.sh"; then
  e2e_err "the records the live group reads were not put back; it may fail on what an earlier run left"
fi

e2e_log "flutter test integration_test -d ${device} (server=${PUBLIRA_BASE_URL} live=${PUBLIRA_LIVE_API})"

collect_failure_artifacts() {
  e2e_err "collecting mobile E2E artifacts under ${ART_DIR}"
  local on_adb=false app_pid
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
    # An app still running is one Android wrote no traces of.
    app_pid="$(adb -s "${device}" shell pidof "$(mobile_dev_application_id)")" || true
    if [[ -n "${app_pid}" ]]; then
      {
        adb -s "${device}" shell su 0 debuggerd -j "${app_pid}" || true
        adb -s "${device}" shell su 0 debuggerd -b "${app_pid}" || true
      } > "${ART_DIR}/app-stacks.txt" 2>&1
    fi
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
  {
    echo "=== flutter devices ==="
    (cd "${MOBILE_DIR}" && flutter devices) || true
    echo "=== adb devices ==="
    adb devices -l || true
  } > "${ART_DIR}/devices.txt" 2>&1 || true
}

# Publira's own identity, whatever another manifest generated before.
(cd "${MOBILE_DIR}" && dart run scripts/app_manifest.dart --generate)

# Runs a function in the background, in a process group of its own, so that
# end_group reaches everything it started.
start_group() {
  set -m
  "$@" < /dev/null &
  set +m
}

end_group() {
  local group="$1" waited
  kill -TERM -- "-${group}" 2> /dev/null || return 0
  for ((waited = 0; waited < 10; waited++)); do
    kill -0 -- "-${group}" 2> /dev/null || return 0
    sleep 1
  done
  kill -KILL -- "-${group}" 2> /dev/null || true
}

# The desktop build has no display or desktop session here, and writes its
# failure screenshots under the system temp directory, which is this run's own.
runner=()
linux_tmp=''
test_group=''
collect_group=''
cleanup() {
  if [[ -n "${collect_group}" ]]; then
    end_group "${collect_group}"
  fi
  if [[ -n "${test_group}" ]]; then
    end_group "${test_group}"
  fi
  if [[ -n "${linux_tmp}" ]]; then
    rm -rf "${linux_tmp}"
  fi
}
trap cleanup EXIT
if [[ "${device}" == linux ]]; then
  linux_tmp="$(mktemp -d)"
  export TMPDIR="${linux_tmp}"
  runner=(bash "${MOBILE_DIR}/scripts/linux-session.sh")
fi

flutter_log="${ART_DIR}/flutter-test.log"

# Outlives the signal that ends the group, so that `flutter test` can still
# print while it shuts down.
keep_flutter_log() {
  trap '' TERM
  tee "${flutter_log}"
}

run_flutter_test() {
  cd "${MOBILE_DIR}"
  "${runner[@]}" flutter test integration_test \
    -d "${device}" \
    --reporter expanded \
    --dart-define="PUBLIRA_LIVE_API=${PUBLIRA_LIVE_API}" \
    --dart-define="PUBLIRA_BASE_URL=${PUBLIRA_BASE_URL}" \
    --dart-define="PUBLIRA_TENANT_HOST=${PUBLIRA_TENANT_HOST}" \
    "$@" |& keep_flutter_log
}

# Waits for `flutter test` and answers with its status, or fails while it still
# runs once it has printed nothing for too long.
wait_for_flutter_test() {
  local printed=0 size last_output="${SECONDS}" limit status=0
  while kill -0 "${test_group}" 2> /dev/null; do
    sleep 1
    size="$(wc -c < "${flutter_log}")"
    if [[ "${size}" -ne "${printed}" ]]; then
      printed="${size}"
      last_output="${SECONDS}"
      continue
    fi
    limit="${BUILD_STALL_SECONDS}"
    if grep -q ' Built build/' "${flutter_log}"; then
      limit="${TEST_STALL_SECONDS}"
    fi
    if ((SECONDS - last_output >= limit)); then
      e2e_err "flutter test has printed nothing for ${limit}s; ending the run"
      return 1
    fi
  done
  wait "${test_group}" || status=$?
  test_group=''
  return "${status}"
}

: > "${flutter_log}"
start_group run_flutter_test "$@"
test_group=$!
status=0
wait_for_flutter_test || status=$?

if [[ "${status}" -ne 0 ]]; then
  # A stalled run is ended only on exit, because ending it stops the app.
  start_group collect_failure_artifacts
  collect_group=$!
  for ((waited = 0; waited < COLLECT_SECONDS; waited++)); do
    kill -0 "${collect_group}" 2> /dev/null || break
    sleep 1
  done
fi
exit "${status}"
