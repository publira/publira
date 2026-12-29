#!/usr/bin/env bash
# Runs check-proto-compat.sh against a stubbed `git` that hands it a local
# repository in place of github.com and stalls on demand, and checks that a stall
# costs a retry, that github.com is named when every attempt stalls, and that an
# incompatible proto/ fails without one. Needs `buf`, and no network.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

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

PUBLIRA_STUB_GIT="$(command -v git)"
PUBLIRA_STUB_TIMEOUT="$(command -v timeout)"
PUBLIRA_STUB_RELEASES="${test_dir}/releases"
export PUBLIRA_STUB_GIT PUBLIRA_STUB_TIMEOUT PUBLIRA_STUB_RELEASES

stub_bin="${test_dir}/bin"
mkdir -p "${stub_bin}"

# Stalls the first PUBLIRA_STUB_STALLS runs of the subcommand
# PUBLIRA_STUB_STALLED. The stall is a child that holds git's output open, as
# git's transport helper does.
cat > "${stub_bin}/git" << 'EOF'
#!/usr/bin/env bash
url=https://github.com/publira/publira.git
if [[ " $* " == *" ${url} "* ]]; then
  for subcommand in ls-remote fetch; do
    [[ " $* " == *" ${subcommand} "* ]] || continue
    echo "${subcommand}" >> "${PUBLIRA_STUB_LOG}/git"
    if [[ "${subcommand}" == "${PUBLIRA_STUB_STALLED}" ]] &&
      (($(grep -c "^${subcommand}$" "${PUBLIRA_STUB_LOG}/git") <= PUBLIRA_STUB_STALLS)); then
      "${PUBLIRA_STUB_TIMEOUT}" --foreground 60 tail -f /dev/null &
      echo "$!" >> "${PUBLIRA_STUB_LOG}/stalled"
      wait
    fi
  done
fi
exec "${PUBLIRA_STUB_GIT}" "${@/#"${url}"/"${PUBLIRA_STUB_RELEASES}"}"
EOF

# Records the seconds the script allows, and shortens them to
# PUBLIRA_STUB_LIMIT.
cat > "${stub_bin}/timeout" << 'EOF'
#!/usr/bin/env bash
echo "$2" >> "${PUBLIRA_STUB_LOG}/seconds"
exec "${PUBLIRA_STUB_TIMEOUT}" "$1" "${PUBLIRA_STUB_LIMIT}" "${@:3}"
EOF

# Records the seconds between two attempts instead of taking them.
cat > "${stub_bin}/sleep" << 'EOF'
#!/usr/bin/env bash
echo "$1" >> "${PUBLIRA_STUB_LOG}/seconds"
EOF
chmod +x "${stub_bin}/git" "${stub_bin}/timeout" "${stub_bin}/sleep"

stub_git() {
  "${PUBLIRA_STUB_GIT}" -c user.name=test -c user.email=test@example.com \
    -c commit.gpgsign=false -c tag.gpgsign=false "$@"
}

# A release, and a later prerelease that has already dropped a field, which the
# script must not compare with.
write_proto() {
  mkdir -p "$1/proto/publira/v1"
  printf 'syntax = "proto3";\n\npackage publira.v1;\n\nmessage Series {\n%s\n}\n' "$2" \
    > "$1/proto/publira/v1/series.proto"
}
mkdir "${PUBLIRA_STUB_RELEASES}"
stub_git -C "${PUBLIRA_STUB_RELEASES}" init --quiet
cp "${SCRIPT_DIR}/../buf.yaml" "${PUBLIRA_STUB_RELEASES}"
write_proto "${PUBLIRA_STUB_RELEASES}" $'  string id = 1;\n  string title = 2;'
stub_git -C "${PUBLIRA_STUB_RELEASES}" add .
stub_git -C "${PUBLIRA_STUB_RELEASES}" commit --quiet --message release
stub_git -C "${PUBLIRA_STUB_RELEASES}" tag v0.9.0
stub_git -C "${PUBLIRA_STUB_RELEASES}" tag v0.10.0
write_proto "${PUBLIRA_STUB_RELEASES}" $'  string id = 1;'
stub_git -C "${PUBLIRA_STUB_RELEASES}" commit --quiet --all --message prerelease
stub_git -C "${PUBLIRA_STUB_RELEASES}" tag v0.11.0-rc.1

stub_git clone --quiet "${PUBLIRA_STUB_RELEASES}" "${test_dir}/compatible"
write_proto "${test_dir}/compatible" $'  string id = 1;\n  string title = 2;\n  string summary = 3;'
stub_git clone --quiet "${PUBLIRA_STUB_RELEASES}" "${test_dir}/breaking"

# Starts the script for case $1 in checkout $2, with the first $4 runs of the
# subcommand $3 stalled and $5 seconds for each network command.
start() {
  local log="${test_dir}/log-$1"
  mkdir -p "${log}/tmp"
  : > "${log}/git"
  : > "${log}/seconds"
  : > "${log}/stalled"
  (
    cd "${test_dir}/$2"
    export PATH="${stub_bin}:${PATH}" TMPDIR="${log}/tmp" PUBLIRA_STUB_LOG="${log}" \
      PUBLIRA_STUB_STALLED="$3" PUBLIRA_STUB_STALLS="$4" PUBLIRA_STUB_LIMIT="$5"
    status=0
    bash "${SCRIPT_DIR}/check-proto-compat.sh" > "${log}/out" 2>&1 &
    echo "$!" > "${log}/pid"
    wait "$!" || status=$?
    echo "${status}" > "${log}/status"
  ) &
}

# check <case> <what it shows> <exit status: 0 or 1> <ls-remote runs> <fetch runs> <output>
check() {
  local log="${test_dir}/log-$1" what="$2" actual failed=0 pid
  if [[ "$3" == 0 ]]; then
    [[ "$(< "${log}/status")" == 0 ]] || failed=1
  else
    [[ "$(< "${log}/status")" != 0 ]] || failed=1
  fi
  actual="$(grep -c '^ls-remote$' "${log}/git" || true) $(grep -c '^fetch$' "${log}/git" || true)"
  [[ "${actual}" == "$4 $5" ]] || failed=1
  [[ "$(< "${log}/out")" == *"$6"* ]] || failed=1
  while read -r pid; do
    ! kill -0 "${pid}" 2> /dev/null || failed=1
  done < "${log}/stalled"
  [[ -z "$(ls -A "${log}/tmp")" ]] || failed=1
  if ((failed)); then
    fail "${what} (exit $(< "${log}/status"), ls-remote and fetch runs ${actual}):"
    cat "${log}/out" >&2
  else
    pass "${what}"
  fi
}

unreachable="Could not reach github.com"

start compatible compatible none 0 60
start breaking breaking none 0 60
start tags-once compatible ls-remote 1 3
start fetch-once compatible fetch 1 3
start tags-always compatible ls-remote 99 1
start fetch-always compatible fetch 99 3
start ended compatible ls-remote 99 50
until [[ -s "${test_dir}/log-ended/stalled" ]]; do sleep 0.1; done
kill "$(< "${test_dir}/log-ended/pid")"
wait

check compatible "a compatible proto/ passes against the newest release" 0 1 1 \
  "proto/: compatible with v0.10.0."
check breaking "an incompatible proto/ fails on the first attempt" 1 1 1 \
  'Previously present field "2" with name "title"'
check tags-once "a tag list that stalls once is read again" 0 2 1 \
  "\`git ls-remote\` failed or stalled (attempt 1 of 3)"
check fetch-once "a fetch that stalls once is run again" 0 1 2 \
  "\`git fetch\` failed or stalled (attempt 1 of 3)"
check tags-always "a tag list that always stalls names github.com" 1 3 0 "${unreachable}"
check fetch-always "a fetch that always stalls names github.com" 1 1 3 "${unreachable}"
check ended "a script that is ended takes the stalled git with it" 1 1 0 ""

if grep -qF "${unreachable}" "${test_dir}/log-breaking/out"; then
  fail "an incompatible proto/ is reported as github.com being out of reach"
fi

# The step may take a third of the 20 minutes the Check job has, however the
# attempts end.
for name in tags-always fetch-always; do
  seconds="$(awk '{ total += $1 } END { print total }' "${test_dir}/log-${name}/seconds")"
  if ((seconds > 400)); then
    fail "${name}: the attempts may take ${seconds}s"
  else
    pass "${name}: the attempts take at most ${seconds}s"
  fi
done

if ((failures)); then
  printf '%d check(s) failed\n' "${failures}" >&2
  exit 1
fi
