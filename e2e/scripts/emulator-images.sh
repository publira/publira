#!/usr/bin/env bash
# Hand the emulators' images from the CI job that builds them to the ones that
# run the stack, which start it with PUBLIRA_E2E_PREBUILT_EMULATORS=1.
#   emulator-images.sh <save|load> <file>
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

file="${2:-}"
if [[ -z "${file}" ]]; then
  e2e_err "usage: emulator-images.sh <save|load> <file>"
  exit 2
fi

case "${1}" in
  save)
    e2e_retry "build the emulators' images" compose build "${E2E_EMULATOR_NAMES[@]}"
    # One archive of them all, so the layers they share are in it once. The
    # names are the ones compose gives the images it builds.
    docker save "${E2E_EMULATOR_NAMES[@]/#/${COMPOSE_PROJECT_NAME}-}" | gzip -1 > "${file}"
    ;;
  load)
    docker load --input "${file}"
    ;;
  *)
    e2e_err "usage: emulator-images.sh <save|load> <file>"
    exit 2
    ;;
esac
