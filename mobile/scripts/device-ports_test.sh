#!/usr/bin/env bash
# Runs e2e-test.sh against stubbed `adb`, `flutter`, `dart`, and `psql`, and
# checks which address each kind of device is given, whether the E2E stack's
# port is reversed onto it, whether its response limit is raised and its error
# dialogs are hidden, whether the live group's records are put back before it
# runs, which artifacts a failing run collects from it, that a run whose app
# never reports a test is ended, and which stalled run is started again.
# CI's mobile E2E only ever runs on an emulator, so the physical-device and
# Linux desktop paths are exercised here and nowhere else.
set -euo pipefail

MOBILE_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

test_dir="$(mktemp -d)"
trap 'rm -rf "${test_dir}"' EXIT

failures=0
fail() {
  printf 'not ok - %s\n' "$*" >&2
  failures=$((failures + 1))
}

pass() {
  printf 'ok - %s\n' "$*"
}

stub_bin="${test_dir}/bin"
mkdir -p "${stub_bin}"
# adb answers for `R5CT*` (a phone on a cable) and `emulator-*` serials only,
# and every emulator reaches the API at once. An emulator keeps the response
# limit a run gave it, as until its next boot, and `emulator-5556` has no root.
cat > "${stub_bin}/adb" << 'EOF'
#!/usr/bin/env bash
printf 'adb %s\n' "$*" >> "${PUBLIRA_STUB_LOG}"
case "$2" in
  R5CT* | emulator-*) ;;
  *) exit 1 ;;
esac
case "$*" in
  *' logcat -d --pid=4242 -s flutter')
    [[ -z "${PUBLIRA_STUB_VM_SERVICE:-}" ]] ||
      echo 'I flutter : The Dart VM service is listening on http://127.0.0.1:40945/x=/'
    ;;
esac
[[ "$3" == shell ]] || exit 0
case "$*" in
  '-s emulator-5556 shell '*'su 0 '*) exit 1 ;;
  *' pidof dev.publira.app.dev') [[ -z "${PUBLIRA_STUB_STALL:-}" ]] || echo 4242 ;;
  *' getprop sys.boot_completed') echo 1 ;;
  *' getprop ro.hw_timeout_multiplier') cat "${PUBLIRA_STUB_LOG}.multiplier" 2> /dev/null ;;
  *' setprop ro.hw_timeout_multiplier '*)
    sed -n 's/^.* setprop ro\.hw_timeout_multiplier \([0-9]*\).*$/\1/p' <<< "$*" > "${PUBLIRA_STUB_LOG}.multiplier"
    ;;
  *) printf 'HTTP/1.0 404 Not Found\n' ;;
esac
exit 0
EOF
# `flutter test` builds in silence for PUBLIRA_STUB_BUILD_SECONDS and exits with
# PUBLIRA_STUB_TEST_STATUS, and a failure leaves a screenshot where the Linux
# desktop build writes them. With PUBLIRA_STUB_STALL, that many runs hang once the
# app is built, in a process of its own, until they are told to end. They print
# PUBLIRA_STUB_REPORTED first.
cat > "${stub_bin}/flutter" << 'EOF'
#!/usr/bin/env bash
printf 'flutter %s\n' "$*" >> "${PUBLIRA_STUB_LOG}"
[[ "$1" == test ]] || exit 0
sleep "${PUBLIRA_STUB_BUILD_SECONDS:-0}"
echo '00:00 +0: loading integration_test/app_test.dart'
echo '✓ Built build/app/outputs/flutter-apk/app-dev-debug.apk'
if [[ "$(grep -c '^flutter test ' "${PUBLIRA_STUB_LOG}")" -le "${PUBLIRA_STUB_STALL:-0}" ]]; then
  [[ -z "${PUBLIRA_STUB_REPORTED:-}" ]] || echo "${PUBLIRA_STUB_REPORTED}"
  trap 'echo "flutter ended" >> "${PUBLIRA_STUB_LOG}"; exit 143' TERM
  sleep 300 &
  echo $! > "${PUBLIRA_STUB_LOG}.stalled"
  wait
fi
if [[ "${PUBLIRA_STUB_TEST_STATUS}" -ne 0 ]]; then
  mkdir -p "${TMPDIR}/publira-integration"
  : > "${TMPDIR}/publira-integration/failure.png"
  echo 'the stubbed run failed' >&2
  exit "${PUBLIRA_STUB_TEST_STATUS}"
fi
EOF
cat > "${stub_bin}/dart" << 'EOF'
#!/usr/bin/env bash
EOF
cat > "${stub_bin}/psql" << 'EOF'
#!/usr/bin/env bash
printf 'psql %s\n' "${@: -1}" >> "${PUBLIRA_STUB_LOG}"
exit "${PUBLIRA_STUB_PSQL_STATUS:-0}"
EOF
# The Linux desktop's session: each wrapper logs itself and runs its command.
cat > "${stub_bin}/dbus-run-session" << 'EOF'
#!/usr/bin/env bash
printf 'dbus-run-session\n' >> "${PUBLIRA_STUB_LOG}"
shift
exec "$@"
EOF
cat > "${stub_bin}/xvfb-run" << 'EOF'
#!/usr/bin/env bash
printf 'xvfb-run\n' >> "${PUBLIRA_STUB_LOG}"
while [[ "$1" == --* ]]; do shift; done
exec "$@"
EOF
cat > "${stub_bin}/xauth" << 'EOF'
#!/usr/bin/env bash
EOF
cat > "${stub_bin}/gnome-keyring-daemon" << 'EOF'
#!/usr/bin/env bash
cat > /dev/null
EOF
cat > "${stub_bin}/pkg-config" << 'EOF'
#!/usr/bin/env bash
EOF
chmod +x "${stub_bin}"/*

port=18123

# What the stubbed `dart` leaves ungenerated.
mkdir -p "${test_dir}/generated"
echo 'publira.applicationId=dev.publira.app' > "${test_dir}/generated/app.properties"

# Runs e2e-test.sh on device $1 with `flutter test` exiting with $2 (0 when
# omitted), checks the script exits with the same status, and leaves the
# stubs' calls in ${log} and the run's artifacts under ${artifacts}. A run that
# hangs is ended with status 1, whatever `flutter test` would have exited with.
run_on() {
  local expected="${2:-0}" status=0
  log="${test_dir}/$1.log"
  artifacts="${test_dir}/run-$1-${expected}/artifacts"
  : > "${log}"
  env -u PUBLIRA_BASE_URL -u PUBLIRA_TENANT_HOST \
    PATH="${stub_bin}:${PATH}" \
    PUBLIRA_STUB_LOG="${log}" \
    PUBLIRA_STUB_TEST_STATUS="${expected}" \
    PUBLIRA_E2E_RUN_DIR="${artifacts%/artifacts}" \
    PUBLIRA_E2E_MOBILE_DEVICE="$1" \
    PUBLIRA_E2E_PUBLIC_API_PORT="${port}" \
    PUBLIRA_LIVE_API="${PUBLIRA_LIVE_API:-true}" \
    PUBLIRA_MOBILE_GENERATED_DIR="${test_dir}/generated" \
    PUBLIRA_E2E_MOBILE_STALL_SECONDS=2 \
    bash "${MOBILE_SCRIPTS_DIR}/e2e-test.sh" > /dev/null 2>&1 || status=$?
  if [[ "${status}" -ne "${expected}" ]]; then
    fail "e2e-test.sh on $1 exited with ${status}, not ${expected}"
  fi
}

run_on R5CT123
reverse_line="$(grep -n "^adb -s R5CT123 reverse tcp:${port} tcp:${port}$" "${log}" | cut -d: -f1 || true)"
test_line="$(grep -n '^flutter test integration_test -d R5CT123 ' "${log}" | cut -d: -f1 || true)"
if [[ -n "${reverse_line}" && -n "${test_line}" && "${reverse_line}" -lt "${test_line}" ]]; then
  pass "a physical device has the E2E port reversed onto it before flutter test"
else
  fail "a physical device was not given tcp:${port} before flutter test: $(cat "${log}")"
fi
if grep -q "PUBLIRA_BASE_URL=http://127.0.0.1:${port}" "${log}"; then
  pass "a physical device is given its own loopback"
else
  fail "a physical device was given another address: $(cat "${log}")"
fi
if grep -qE ' settings put | su 0 ' "${log}"; then
  fail "a physical device had its settings changed: $(cat "${log}")"
else
  pass "a physical device keeps its settings"
fi

run_on emulator-5554
if grep -q ' reverse ' "${log}"; then
  fail "an emulator had a port reversed: $(cat "${log}")"
else
  pass "an emulator has no port reversed"
fi
if grep -q "PUBLIRA_BASE_URL=http://10.0.2.2:${port}" "${log}"; then
  pass "an emulator is given 10.0.2.2"
else
  fail "an emulator was given another address: $(cat "${log}")"
fi
if [[ "$(grep -oE '(hide_error_dialogs 1|CLOSE_SYSTEM_DIALOGS|^flutter test)' "${log}")" == $'hide_error_dialogs 1\nCLOSE_SYSTEM_DIALOGS\nflutter test' ]]; then
  pass "an emulator has its error dialogs hidden, then closed, before flutter test"
else
  fail "an emulator did not have its error dialogs hidden before flutter test: $(cat "${log}")"
fi
if [[ "$(tr '\n' ' ' < "${log}")" =~ su\ 0\ stop\ .*setprop\ ro\.hw_timeout_multiplier\ 6\ .*su\ 0\ start\ .*hide_error_dialogs\ 1\ .*flutter\ test ]]; then
  pass "an emulator is restarted with a longer response limit before its error dialogs are hidden"
else
  fail "an emulator was not given a longer response limit first: $(cat "${log}")"
fi

run_on emulator-5554
if grep -q ' su 0 stop ' "${log}"; then
  fail "an emulator that has the longer response limit was restarted again: $(cat "${log}")"
else
  pass "an emulator that has the longer response limit is not restarted again"
fi

run_on emulator-5556
if ! grep -q ' su 0 stop ' "${log}" && grep -q '^flutter test ' "${log}"; then
  pass "an emulator without root runs the tests with its own response limit"
else
  fail "an emulator without root did not go straight to the tests: $(cat "${log}")"
fi

run_on linux
if grep -q ' reverse ' "${log}"; then
  fail "a target adb does not answer for had a port reversed: $(cat "${log}")"
else
  pass "a target adb does not answer for has no port reversed"
fi
if grep -q "PUBLIRA_BASE_URL=http://127.0.0.1:${port}" "${log}"; then
  pass "a target adb does not answer for is given loopback"
else
  fail "a target adb does not answer for was given another address: $(cat "${log}")"
fi
if [[ "$(grep -oE '^(dbus-run-session|xvfb-run|flutter test)' "${log}")" == $'dbus-run-session\nxvfb-run\nflutter test' ]]; then
  pass "the Linux desktop runs flutter test under Xvfb in a D-Bus session"
else
  fail "the Linux desktop ran flutter test outside its session: $(cat "${log}")"
fi

if [[ "$(grep -oE '^(psql .*|flutter test)' "${log}" | sed 's|/.*/||')" == $'psql 310_mobile_reader_records.sql\npsql 830_mobile_reader_mfa.sql\nflutter test' ]]; then
  pass "the live group's records are put back before flutter test"
else
  fail "the live group's records were not put back before flutter test: $(cat "${log}")"
fi

PUBLIRA_LIVE_API=false run_on linux
if grep -q '^psql ' "${log}"; then
  fail "a run without the live group wrote to the database: $(cat "${log}")"
else
  pass "a run without the live group leaves the database alone"
fi

PUBLIRA_STUB_PSQL_STATUS=2 run_on linux
if grep -q '^flutter test ' "${log}"; then
  pass "a run with no database to reach still runs flutter test"
else
  fail "a run with no database to reach did not run flutter test: $(cat "${log}")"
fi

# Any adb command but get-state waits for the device to appear, and the Linux
# desktop never does.
run_on linux 1
if grep -E '^adb -s linux ' "${log}" | grep -v ' get-state$' > /dev/null; then
  fail "a failing run on a target adb does not answer for asked adb for its artifacts: $(cat "${log}")"
else
  pass "a failing run on a target adb does not answer for asks adb only whether it answers"
fi
if [[ -f "${artifacts}/screenshots/failure.png" ]]; then
  pass "a failing run on the Linux desktop keeps its screenshots"
else
  fail "a failing run on the Linux desktop lost its screenshots: $(find "${artifacts}" 2>&1)"
fi

run_on emulator-5554 1
if grep -q '^adb -s emulator-5554 logcat -d$' "${log}"; then
  pass "a failing run on an emulator collects its logcat"
else
  fail "a failing run on an emulator did not collect its logcat: $(cat "${log}")"
fi
if grep -q '^adb -s emulator-5554 shell .*su 0 tar .*anr$' "${log}" && [[ -f "${artifacts}/anr.tar" ]]; then
  pass "a failing run on an emulator collects the traces of what stopped responding"
else
  fail "a failing run on an emulator did not collect the traces: $(cat "${log}")"
fi
if grep -q ' Built build/' "${artifacts}/flutter-test.log" && grep -qx 'the stubbed run failed' "${artifacts}/flutter-test.log"; then
  pass "a failing run keeps what flutter test printed to stdout and stderr"
else
  fail "a failing run lost some of what flutter test printed: $(cat "${artifacts}/flutter-test.log")"
fi

PUBLIRA_STUB_STALL=1 run_on emulator-5554 1
if [[ "$(grep -oE '(logcat -d|debuggerd -[jb] 4242|flutter ended)$' "${log}")" == $'logcat -d\ndebuggerd -j 4242\ndebuggerd -b 4242\nflutter ended' ]]; then
  pass "a run whose app never reports a test is ended after its logcat and stacks are collected"
else
  fail "a run whose app never reports a test was not collected from, then ended: $(cat "${log}")"
fi
if kill -0 "$(cat "${log}.stalled")" 2> /dev/null; then
  fail "a run that was ended left a process of flutter test behind"
else
  pass "a run that was ended leaves no process of flutter test behind"
fi

if [[ "$(grep -c '^flutter test ' "${log}")" -eq 1 ]]; then
  pass "a stalled run whose app printed no VM service line is not started again"
else
  fail "a stalled run whose app printed no VM service line was started again: $(cat "${log}")"
fi

PUBLIRA_STUB_STALL=1 PUBLIRA_STUB_VM_SERVICE=1 run_on emulator-5554
if [[ "$(grep -oE '(^flutter test|logcat -d$|flutter ended)' "${log}")" == $'flutter test\nlogcat -d\nflutter ended\nflutter test' ]]; then
  pass "a run that stalled after the VM service line is collected from, ended, and started again"
else
  fail "a run that stalled after the VM service line was not started again: $(cat "${log}")"
fi
if [[ -f "${artifacts}/stalled-run/log-reader.txt" && -f "${artifacts}/stalled-run/flutter-test.log" ]]; then
  pass "a run that was started again keeps what the stalled one left"
else
  fail "a run that was started again lost what the stalled one left: $(find "${artifacts}" 2>&1)"
fi

PUBLIRA_STUB_STALL=2 PUBLIRA_STUB_VM_SERVICE=1 run_on emulator-5554 1
if [[ "$(grep -c '^flutter test ' "${log}")" -eq 2 ]]; then
  pass "a run that stalls again is not started a third time"
else
  fail "a run that stalls again did not end after two runs: $(cat "${log}")"
fi

PUBLIRA_STUB_STALL=1 PUBLIRA_STUB_VM_SERVICE=1 PUBLIRA_STUB_REPORTED='00:01 +0: a group a test' run_on emulator-5554 1
if [[ "$(grep -c '^flutter test ' "${log}")" -eq 1 && ! -e "${artifacts}/stalled-run" ]]; then
  pass "a run that stalled after a test was reported is not started again"
else
  fail "a run that stalled after a test was reported was started again: $(cat "${log}")"
fi

PUBLIRA_STUB_BUILD_SECONDS=4 run_on emulator-5554
if grep -q ' logcat ' "${log}"; then
  fail "a build silent for longer than the tests may be was ended: $(cat "${log}")"
else
  pass "a build silent for longer than the tests may be still finishes"
fi

[[ "${failures}" -eq 0 ]]
