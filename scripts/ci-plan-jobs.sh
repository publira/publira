#!/usr/bin/env bash
# Plan which CI jobs and Docker matrix entries to run.
# Invoked from .github/workflows/ci.yml (Detect changes / Plan jobs).
#
# Inputs (env):
#   EVENT_NAME, DOCKER_MODE_INPUT
#   FILTER_FORMAT, FILTER_CHECK, FILTER_CHECK_DOCS, FILTER_LINT_GO, FILTER_LINT_RUST, FILTER_SCAN_GO, FILTER_SCAN_DEPENDENCIES, FILTER_TEST_GO, FILTER_TEST_GO_DOCS, FILTER_TEST_RUST, FILTER_TEST_TS, FILTER_TEST_BASH, FILTER_TEST_DB_MIGRATIONS, FILTER_TEST_MOBILE, FILTER_TEST_MOBILE_E2E, FILTER_TEST_MOBILE_IOS, FILTER_TEST_E2E,
#   FILTER_TEST_E2E_SEARCH, FILTER_TEST_RESTORE, FILTER_TEST_RESTORE_DOCS, FILTER_TEST_BOOTSTRAP, FILTER_TEST_ROUTING, FILTER_TEST_DEPLOY, FILTER_TEST_UPGRADE,
#   FILTER_TEST_UPGRADE_DOCS, FILTER_BUILD
#   FILTER_DOCKER_WEB, FILTER_DOCKER_SERVER, FILTER_DOCKER_PUBLIRACTL, FILTER_DOCKER_NODE, FILTER_DOCKER_IMAGE_PROCESSOR, FILTER_DOCKER_CORE
#   GITHUB_OUTPUT (required)
set -euo pipefail

if [[ -z "${GITHUB_OUTPUT:-}" ]]; then
  echo "GITHUB_OUTPUT is required" >&2
  exit 1
fi

event="${EVENT_NAME:-}"
docker_mode_input="${DOCKER_MODE_INPUT:-verify}"
if [[ -z "${docker_mode_input}" ]]; then
  docker_mode_input="verify"
fi

flag() {
  local name="$1"
  [[ "${!name:-}" == "true" ]]
}

# Fixed matrix rows (JSON objects, no spaces needed for GITHUB_OUTPUT single-line).
rep_web='{"role":"web","target":"web-storefront","port":"3000","arch":"amd64","runner":"ubuntu-26.04"}'
rep_server='{"role":"server","target":"publira","port":"","arch":"amd64","runner":"ubuntu-26.04"}'
rep_publiractl='{"role":"publiractl","target":"publiractl","port":"","arch":"amd64","runner":"ubuntu-26.04"}'
rep_node='{"role":"node","target":"email-renderer","port":"8080","arch":"amd64","runner":"ubuntu-26.04"}'

full_web_storefront='{"role":"web","target":"web-storefront","port":"3000","arch":"amd64","runner":"ubuntu-26.04"}'
full_web_admin='{"role":"web","target":"web-admin","port":"4000","arch":"amd64","runner":"ubuntu-26.04"}'
full_web_platform='{"role":"web","target":"web-platform","port":"4100","arch":"amd64","runner":"ubuntu-26.04"}'
full_server='{"role":"server","target":"publira","port":"","arch":"amd64","runner":"ubuntu-26.04"}'
full_publiractl='{"role":"publiractl","target":"publiractl","port":"","arch":"amd64","runner":"ubuntu-26.04"}'
full_node_email_renderer='{"role":"node","target":"email-renderer","port":"8080","arch":"amd64","runner":"ubuntu-26.04"}'
# The image processing service compiles its native codecs, with the assembly
# each architecture has of its own, so its one target builds on both.
image_processor_amd64='{"role":"image-processor","target":"image-processor","port":"","arch":"amd64","runner":"ubuntu-26.04"}'
image_processor_arm64='{"role":"image-processor","target":"image-processor","port":"","arch":"arm64","runner":"ubuntu-26.04-arm"}'
skip_row='{"role":"none","target":"skip","port":"","arch":"amd64","runner":"ubuntu-26.04"}'

join_json_array() {
  local first=1
  local item
  printf '['
  for item in "$@"; do
    if ((first)); then
      first=0
    else
      printf ','
    fi
    printf '%s' "${item}"
  done
  printf ']'
}

format=false
check=false
lint_go=false
lint_rust=false
scan_go=false
scan_dependencies=false
test_go=false
test_rust=false
test_ts=false
test_bash=false
test_db_migrations=false
test_mobile=false
test_mobile_e2e=false
test_mobile_ios=false
test_e2e=false
test_e2e_search=false
test_restore=false
test_bootstrap=false
test_routing=false
test_deploy=false
test_upgrade=false
build=false
matrix_items=()

case "${event}" in
  schedule)
    # Nightly: Docker full matrix, plus the bootstrap, deploy, and upgrade
    # checks. Their path filters are deliberately narrow (config paths), so a
    # nightly run is what catches drift coming from ordinary server/ or apps/
    # changes.
    test_bootstrap=true
    test_deploy=true
    test_upgrade=true
    matrix_items=(
      "${full_web_storefront}"
      "${full_web_admin}"
      "${full_web_platform}"
      "${full_server}"
      "${full_publiractl}"
      "${full_node_email_renderer}"
      "${image_processor_amd64}"
      "${image_processor_arm64}"
    )
    ;;
  workflow_dispatch)
    # Manual: always host CI + selected Docker set.
    format=true
    check=true
    lint_go=true
    lint_rust=true
    scan_go=true
    scan_dependencies=true
    test_go=true
    test_rust=true
    test_ts=true
    test_bash=true
    test_db_migrations=true
    test_mobile=true
    test_mobile_e2e=true
    test_mobile_ios=true
    test_e2e=true
    test_e2e_search=true
    test_restore=true
    test_bootstrap=true
    test_routing=true
    test_deploy=true
    test_upgrade=true
    build=true
    if [[ "${docker_mode_input}" == "full" ]]; then
      matrix_items=(
        "${full_web_storefront}"
        "${full_web_admin}"
        "${full_web_platform}"
        "${full_server}"
        "${full_publiractl}"
        "${full_node_email_renderer}"
        "${image_processor_amd64}"
        "${image_processor_arm64}"
      )
    else
      matrix_items=("${rep_web}" "${rep_server}" "${rep_publiractl}" "${rep_node}" "${image_processor_amd64}" "${image_processor_arm64}")
    fi
    ;;
  *)
    # pull_request / merge_group / push: path-filter driven.
    if flag FILTER_FORMAT; then format=true; fi
    if flag FILTER_CHECK || flag FILTER_CHECK_DOCS; then check=true; fi
    if flag FILTER_LINT_GO; then lint_go=true; fi
    if flag FILTER_LINT_RUST; then lint_rust=true; fi
    if flag FILTER_SCAN_GO; then scan_go=true; fi
    if flag FILTER_SCAN_DEPENDENCIES; then scan_dependencies=true; fi
    if flag FILTER_TEST_GO || flag FILTER_TEST_GO_DOCS; then test_go=true; fi
    if flag FILTER_TEST_RUST; then test_rust=true; fi
    if flag FILTER_TEST_TS || flag FILTER_TEST_TS_DOCS; then test_ts=true; fi
    if flag FILTER_TEST_BASH; then test_bash=true; fi
    if flag FILTER_TEST_DB_MIGRATIONS; then test_db_migrations=true; fi
    if flag FILTER_TEST_MOBILE; then test_mobile=true; fi
    if flag FILTER_TEST_MOBILE_E2E; then test_mobile_e2e=true; fi
    if flag FILTER_TEST_MOBILE_IOS; then test_mobile_ios=true; fi
    if flag FILTER_TEST_E2E; then test_e2e=true; fi
    if flag FILTER_TEST_E2E_SEARCH; then test_e2e_search=true; fi
    if flag FILTER_TEST_RESTORE || flag FILTER_TEST_RESTORE_DOCS; then test_restore=true; fi
    if flag FILTER_TEST_BOOTSTRAP; then test_bootstrap=true; fi
    if flag FILTER_TEST_ROUTING; then test_routing=true; fi
    if flag FILTER_TEST_DEPLOY; then test_deploy=true; fi
    if flag FILTER_TEST_UPGRADE || flag FILTER_TEST_UPGRADE_DOCS; then test_upgrade=true; fi
    if flag FILTER_BUILD; then build=true; fi
    if flag FILTER_DOCKER_CORE; then
      matrix_items=(
        "${full_web_storefront}"
        "${full_web_admin}"
        "${full_web_platform}"
        "${full_server}"
        "${full_publiractl}"
        "${full_node_email_renderer}"
        "${image_processor_amd64}"
        "${image_processor_arm64}"
      )
    else
      if flag FILTER_DOCKER_WEB; then matrix_items+=("${rep_web}"); fi
      if flag FILTER_DOCKER_SERVER; then matrix_items+=("${rep_server}"); fi
      if flag FILTER_DOCKER_PUBLIRACTL; then matrix_items+=("${rep_publiractl}"); fi
      if flag FILTER_DOCKER_NODE; then matrix_items+=("${rep_node}"); fi
      if flag FILTER_DOCKER_IMAGE_PROCESSOR; then matrix_items+=("${image_processor_amd64}" "${image_processor_arm64}"); fi
    fi
    ;;
esac

if ((${#matrix_items[@]} > 0)); then
  docker_any=true
  docker_matrix="$(join_json_array "${matrix_items[@]}")"
else
  docker_any=false
  # Non-empty placeholder so fromJson never sees an empty array when the job is skipped.
  docker_matrix="$(join_json_array "${skip_row}")"
fi

{
  echo "format=${format}"
  echo "check=${check}"
  echo "lint_go=${lint_go}"
  echo "lint_rust=${lint_rust}"
  echo "scan_go=${scan_go}"
  echo "scan_dependencies=${scan_dependencies}"
  echo "test_go=${test_go}"
  echo "test_rust=${test_rust}"
  echo "test_ts=${test_ts}"
  echo "test_bash=${test_bash}"
  echo "test_db_migrations=${test_db_migrations}"
  echo "test_mobile=${test_mobile}"
  echo "test_mobile_e2e=${test_mobile_e2e}"
  echo "test_mobile_ios=${test_mobile_ios}"
  echo "test_e2e=${test_e2e}"
  echo "test_e2e_search=${test_e2e_search}"
  echo "test_restore=${test_restore}"
  echo "test_bootstrap=${test_bootstrap}"
  echo "test_routing=${test_routing}"
  echo "test_deploy=${test_deploy}"
  echo "test_upgrade=${test_upgrade}"
  echo "build=${build}"
  echo "docker_any=${docker_any}"
  echo "docker_matrix=${docker_matrix}"
} >> "${GITHUB_OUTPUT}"

echo "event=${event}"
echo "format=${format} check=${check} lint_go=${lint_go} lint_rust=${lint_rust} scan_go=${scan_go} scan_dependencies=${scan_dependencies} test_go=${test_go} test_rust=${test_rust} test_ts=${test_ts} test_bash=${test_bash} test_db_migrations=${test_db_migrations} test_mobile=${test_mobile} test_mobile_e2e=${test_mobile_e2e} test_mobile_ios=${test_mobile_ios} test_e2e=${test_e2e} test_e2e_search=${test_e2e_search} test_restore=${test_restore} test_bootstrap=${test_bootstrap} test_routing=${test_routing} test_deploy=${test_deploy} test_upgrade=${test_upgrade} build=${build} docker_any=${docker_any}"
if ((${#matrix_items[@]} > 0)); then
  for item in "${matrix_items[@]}"; do
    # shellcheck disable=SC2001
    role="$(sed -n 's/.*"role":"\([^"]*\)".*/\1/p' <<< "${item}")"
    target="$(sed -n 's/.*"target":"\([^"]*\)".*/\1/p' <<< "${item}")"
    arch="$(sed -n 's/.*"arch":"\([^"]*\)".*/\1/p' <<< "${item}")"
    echo "  docker: ${role}/${target} (${arch})"
  done
fi
