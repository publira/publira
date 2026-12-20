#!/usr/bin/env bash
# Where the app connects, taken from the worktree's selected development
# profile rather than typed out as the shared default stack's 8000.
#
# The app addresses the server directly, the way it does on a device, and not
# the profile's edge: the edge sets `X-Forwarded-Host` from the host name it
# was reached on, and that header is how the app -- which reaches a loopback
# address or an emulator's `10.0.2.2`, never a tenant's domain -- says which
# tenant it is asking about. Through the edge every image is answered 404.
# shellcheck shell=bash

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "${MOBILE_DIR}/.." && pwd)"

# shellcheck source=../../scripts/dev-env/lib.sh
source "${REPO_ROOT}/scripts/dev-env/lib.sh"

# Loads the selected profile and sets the two `--dart-define` values from it,
# leaving a value already exported alone so that a stack of another kind can be
# named on the command line.
#
# $1 is the address the app reaches the profile's ports on: loopback for a
# build running on this machine, `10.0.2.2` for one running in an Android
# emulator, where loopback is the emulator itself.
mobile_load_app_config() {
  local host="${1:-127.0.0.1}" selected
  selected="$(dev_env_read_selection)" ||
    dev_env_die "no profile is selected; run: PUBLIRA_DEV_ENV_PROFILE=<name> pnpm create:dev-env"
  dev_env_load_profile "${selected}"

  MOBILE_PROFILE_NAME="${selected}"
  PUBLIRA_BASE_URL="${PUBLIRA_BASE_URL:-http://${host}:${PUBLIRA_PUBLIC_API_PORT}}"
  # Every profile is seeded from `db/seeds/dev`, whose tenant is stored on the
  # profile's edge port.
  PUBLIRA_TENANT_HOST="${PUBLIRA_TENANT_HOST:-localhost:${PUBLIRA_EDGE_PORT}}"
  export MOBILE_PROFILE_NAME PUBLIRA_BASE_URL PUBLIRA_TENANT_HOST
}

# Generates the build configuration from Publira's own manifest,
# config/app.default.yaml, whose tenant is the one every profile is seeded
# with. Whatever another manifest generated before is replaced.
mobile_generate_build_config() {
  (cd "${MOBILE_DIR}" && dart run scripts/app_manifest.dart --generate)
}

# The application ID the development build is installed under: the generated
# one with the `.dev` suffix `android/app/build.gradle.kts` gives the flavor.
mobile_dev_application_id() {
  local dir="${PUBLIRA_MOBILE_GENERATED_DIR:-.generated}" id
  [[ "${dir}" == /* ]] || dir="${MOBILE_DIR}/${dir}"
  id="$(sed -n 's/^publira\.applicationId=//p' "${dir}/app.properties")"
  [[ -n "${id}" ]] || dev_env_die "no application ID in ${dir}/app.properties"
  printf '%s.dev\n' "${id}"
}

# The two defines, given the address this build is to use: the profile's own
# server for a build on a device, and the one-origin server below for a build
# in a browser.
mobile_dart_defines() {
  local base="$1"
  printf '%s\n' \
    "--dart-define=PUBLIRA_BASE_URL=${base}" \
    "--dart-define=PUBLIRA_TENANT_HOST=${PUBLIRA_TENANT_HOST}"
}

# The address this machine answers on as seen from $1, the device the build
# will run on. Loopback inside an emulator is the emulator itself, which is
# what 10.0.2.2 exists for. A device on a cable has no route here at all, so it
# is given its own loopback and mobile_bind_device_port puts this machine's
# port behind it. An empty serial is a build that runs here (`-d chrome`,
# `-d linux`), where loopback is already this machine.
mobile_device_address() {
  case "$1" in
    emulator-*) printf '10.0.2.2\n' ;;
    *) printf '127.0.0.1\n' ;;
  esac
}

# Whether adb answers for $1. A name it does not is a target of another kind
# -- `chrome`, `linux`, an iOS simulator -- and each of those already runs
# here. Ask this before any other adb command on $1: those wait for the device
# to appear, and a target of another kind never does.
mobile_adb_device() {
  adb -s "$1" get-state > /dev/null 2>&1
}

# Binds this machine's port $2 onto $1's own loopback, which is the address
# mobile_device_address answers with for anything but an emulator.
mobile_bind_device_port() {
  local device="$1" port="$2"
  case "${device}" in
    '' | emulator-*) return 0 ;;
  esac
  mobile_adb_device "${device}" || return 0
  adb -s "${device}" reverse "tcp:${port}" "tcp:${port}" > /dev/null
}

# The serial of the device to use: the one PUBLIRA_MOBILE_DEVICE names, else the
# first attached. Nothing at all when none is attached or `adb` is not installed
# -- which is the Dev Container until `pnpm install:android` has run.
mobile_attached_device() {
  if [[ -n "${PUBLIRA_MOBILE_DEVICE:-}" ]]; then
    printf '%s\n' "${PUBLIRA_MOBILE_DEVICE}"
    return 0
  fi
  command -v adb > /dev/null 2>&1 || return 0
  adb devices 2> /dev/null | awk '$2 == "device" { print $1; exit }' || true
}
