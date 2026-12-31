#!/usr/bin/env bash
# Runs `android-install.sh --attach` against a stubbed `flutter` and JDK
# directories of its own, and checks which JDK Flutter is configured with. The
# directories are a volume that outlives the Dev Container, so an attach meets
# whatever an earlier version of the install left there.
set -euo pipefail

MOBILE_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./android-env.sh
source "${MOBILE_SCRIPTS_DIR}/android-env.sh"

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
cat > "${stub_bin}/flutter" << 'EOF'
#!/usr/bin/env bash
printf 'flutter %s\n' "$*" >> "${PUBLIRA_STUB_LOG}"
EOF
chmod +x "${stub_bin}/flutter"

readonly PINNED="temurin-jdk-${ANDROID_JDK_VERSION}"

# Attaches an install whose ~/Android holds the JDK directories named after $1,
# the case. A name ending in `!` is an extraction that was interrupted, with no
# bin/java. Leaves the exit status in ${status}, the script's output in
# ${output}, and the JDK Flutter was given in ${configured}.
attach_with() {
  local home="${test_dir}/$1" log="${test_dir}/$1.log" jdk
  shift
  mkdir -p "${home}/Android"
  : > "${log}"
  for jdk in "$@"; do
    mkdir -p "${home}/Android/${jdk%!}/bin"
    [[ "${jdk}" == *! ]] && continue
    printf '#!/usr/bin/env bash\n' > "${home}/Android/${jdk}/bin/java"
    chmod +x "${home}/Android/${jdk}/bin/java"
  done
  status=0
  output="$(HOME="${home}" ANDROID_HOME="${home}/Android/Sdk" \
    PATH="${stub_bin}:${PATH}" PUBLIRA_STUB_LOG="${log}" \
    bash "${MOBILE_SCRIPTS_DIR}/android-install.sh" --attach 2>&1)" || status=$?
  configured="$(sed -n "s|^flutter config --jdk-dir ${home}/Android/||p" "${log}")"
}

expect_jdk() {
  if [[ "${status}" -eq 0 && "${configured}" == "$1" ]]; then
    pass "$2"
  else
    fail "$2: exited with ${status}, configured '${configured}': ${output}"
  fi
}

expect_refusal() {
  if [[ "${status}" -ne 0 && -z "${configured}" && "${output}" == *'pnpm install:android'* ]]; then
    pass "$1"
  else
    fail "$1: exited with ${status}, configured '${configured}': ${output}"
  fi
}

attach_with pinned corretto-25.0.5.1.2 temurin-jdk-25.0.1+8.0.LTS "${PINNED}"
expect_jdk "${PINNED}" "the pinned Temurin is chosen over an older one and over Corretto"

attach_with older corretto-25.0.5.1.2 temurin-jdk-25.0.1+8.0.LTS
expect_jdk temurin-jdk-25.0.1+8.0.LTS "a Temurin the pin has moved past still builds"

attach_with corretto corretto-25.0.5.1.2
expect_refusal "an install that has only Corretto is asked to install Temurin"

attach_with unverified "temurin-${ANDROID_JDK_VERSION}"
expect_refusal "a Temurin installed without its signature checked is not reused"

attach_with interrupted corretto-25.0.5.1.2 "${PINNED}!"
expect_refusal "an interrupted Temurin extraction does not let Corretto through"

attach_with none
expect_jdk '' "a machine that never ran the install is left alone"

[[ "${failures}" -eq 0 ]]
