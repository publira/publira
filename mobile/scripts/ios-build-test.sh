#!/usr/bin/env bash
# Builds the iOS app with Xcode and checks that the identity generated from an
# app manifest reached the built app: the dev flavor for the simulator from
# Publira's own manifest, then the production flavor, unsigned, from a manifest
# whose app name Xcode would misread if it were not escaped. The dev part also
# runs the AES the app decrypts pages with. Needs macOS with Xcode, and
# `pnpm install:mobile` run first.
#
# PUBLIRA_MOBILE_IOS_TEST_PART selects dev, production-simulator, or
# production-device. When unset the script runs all three parts in order. Each part generates
# the configuration it builds from, so `Test / Mobile iOS` runs them in jobs of
# their own: a part added here is a matrix entry in ci.yml too.
set -euo pipefail

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${MOBILE_DIR}"

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

simulator_app=build/ios/iphonesimulator/Runner.app
device_app=build/ios/iphoneos/Runner.app

fail() {
  echo "error: $*" >&2
  exit 1
}

# $1 is the app, $2 a key of its Info.plist, $3 the value it has to hold.
expect_info() {
  local actual
  actual="$(/usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist")"
  [[ "${actual}" == "$3" ]] || fail "$1: $2 is '${actual}', not '$3'"
  echo "$1: $2 = ${actual}"
}

# A simulator build carries its entitlements in the executable's
# __TEXT,__entitlements section, where a device build signs them in. $1 is the
# app, and every argument after it an associated domain it has to claim, in
# order.
expect_associated_domains() {
  local app="$1" executable="$1/Runner" thin="${work}/Runner" actual index=0
  shift
  rm -f "${thin}" "${work}/entitlements.plist"
  xcrun lipo "${executable}" -thin "$(xcrun lipo -archs "${executable}" | cut -d' ' -f1)" \
    -output "${thin}" 2> /dev/null || cp "${executable}" "${thin}"
  xcrun segedit "${thin}" -extract __TEXT __entitlements "${work}/entitlements.plist"
  for expected in "$@"; do
    actual="$(/usr/libexec/PlistBuddy -c "Print :com.apple.developer.associated-domains:${index}" \
      "${work}/entitlements.plist")"
    [[ "${actual}" == "${expected}" ]] ||
      fail "${app}: associated domain ${index} is '${actual}', not '${expected}'"
    echo "${app}: com.apple.developer.associated-domains:${index} = ${actual}"
    index=$((index + 1))
  done
}

# `//` starts an xcconfig comment, `$(...)` a reference, and a trailing `;` is
# dropped, so each reaches the app only when the generator escaped it.
app_name='Reader // $(HOME) $5 Club;'
manifest="${work}/app.yaml"

write_tenant_manifest() {
  cat > "${manifest}" << YAML
schemaVersion: 1
app:
  name: '${app_name}'
tenant:
  host: reader.example.com
android:
  applicationId: com.example.reader
ios:
  bundleIdentifier: com.example.reader
  googleSignInClientId: 123456789012-abc123.apps.googleusercontent.com
YAML
  export PUBLIRA_BASE_URL=https://reader.example.com
}

run_dev() {
  echo '--- the AES of ios/Runner against known answers'
  xcrun swiftc -o "${work}/aes-ctr-check" ios/Runner/AesCtr.swift scripts/ios-aes-ctr-check.swift
  "${work}/aes-ctr-check"

  echo '--- dev flavor, simulator, Publira'"'"'s own manifest'
  dart run scripts/app_manifest.dart --generate
  flutter build ios --simulator --debug --flavor dev
  expect_info "${simulator_app}" CFBundleIdentifier dev.publira.app.dev
  expect_info "${simulator_app}" CFBundleDisplayName 'Publira Dev'
  # A manifest naming no Google client registers its bundle identifier instead.
  expect_info "${simulator_app}" CFBundleURLTypes:0:CFBundleURLSchemes:0 dev.publira.app
  expect_associated_domains "${simulator_app}" 'applinks:localhost?mode=developer' \
    'webcredentials:localhost?mode=developer'
}

release_setting() {
  awk -v name="$1" '$1 == name && $2 == "=" { sub(/^[^=]*= /, ""); print; exit }' \
    <<< "${release_settings}"
}

run_production_simulator() {
  write_tenant_manifest

  echo '--- production flavor, simulator, a tenant manifest'
  PUBLIRA_MOBILE_MANIFEST="${manifest}" PUBLIRA_MOBILE_BUILD_TARGET=ios \
    dart run scripts/build.dart --simulator --debug
  expect_info "${simulator_app}" CFBundleIdentifier com.example.reader
  expect_info "${simulator_app}" CFBundleDisplayName "${app_name}"
  expect_info "${simulator_app}" CFBundleURLTypes:0:CFBundleURLSchemes:0 \
    com.googleusercontent.apps.123456789012-abc123
  expect_associated_domains "${simulator_app}" \
    'applinks:reader.example.com?mode=developer' \
    'webcredentials:reader.example.com?mode=developer'

  echo '--- production flavor refusing another tenant host'
  # Straight to Flutter, since scripts/build.dart refuses a host of its own.
  if flutter build ios --simulator --debug --flavor production \
    --dart-define=PUBLIRA_TENANT_HOST=other.example.com \
    --dart-define=PUBLIRA_BASE_URL="${PUBLIRA_BASE_URL}" 2>&1 | tee "${work}/refused.log"; then
    fail 'a production build for another tenant host was not refused'
  fi
  grep -F 'Production builds require --dart-define=PUBLIRA_TENANT_HOST=reader.example.com' \
    "${work}/refused.log" > /dev/null ||
    fail 'the production build failed without the tenant host check refusing it'
}

run_production_device() {
  write_tenant_manifest

  echo '--- production flavor, device, unsigned, a tenant manifest'
  PUBLIRA_MOBILE_MANIFEST="${manifest}" PUBLIRA_MOBILE_BUILD_TARGET=ios \
    dart run scripts/build.dart --no-codesign
  expect_info "${device_app}" CFBundleIdentifier com.example.reader
  expect_info "${device_app}" CFBundleDisplayName "${app_name}"
  expect_info "${device_app}" CFBundleURLTypes:0:CFBundleURLSchemes:0 \
    com.googleusercontent.apps.123456789012-abc123

  # An unsigned build carries no entitlements, and iOS refuses ad hoc signing,
  # so the store configuration's are checked where Xcode resolves them from.
  # Xcode resolves the packages before it prints a setting, and without the
  # directory the build cloned them into it fetches them all a second time.
  release_settings="$(xcodebuild -project ios/Runner.xcodeproj -target Runner \
    -configuration Release-production -clonedSourcePackagesDirPath build/ios/SourcePackages \
    -showBuildSettings 2> /dev/null)"
  entitlements="$(release_setting CODE_SIGN_ENTITLEMENTS)"
  [[ "${entitlements}" == Runner/RunnerRelease.entitlements ]] ||
    fail "Release-production signs with '${entitlements}', not Runner/RunnerRelease.entitlements"
  [[ "$(release_setting PUBLIRA_ASSOCIATED_DOMAIN)" == reader.example.com ]] ||
    fail "Release-production resolves PUBLIRA_ASSOCIATED_DOMAIN to '$(release_setting PUBLIRA_ASSOCIATED_DOMAIN)'"
  # The links the app opens, and the site's passkeys it signs in with.
  index=0
  for service in applinks webcredentials; do
    # shellcheck disable=SC2016 # The reference Xcode expands, written literally.
    domain="${service}"':$(PUBLIRA_ASSOCIATED_DOMAIN)'
    [[ "$(/usr/libexec/PlistBuddy -c "Print :com.apple.developer.associated-domains:${index}" \
      "ios/${entitlements}")" == "${domain}" ]] ||
      fail "ios/${entitlements} does not claim ${domain}"
    echo "Release-production: ${entitlements} claims ${domain} = ${service}:reader.example.com"
    index=$((index + 1))
  done
}

status_before="$(git status --porcelain --untracked-files=all)"

case "${PUBLIRA_MOBILE_IOS_TEST_PART:-all}" in
  dev) run_dev ;;
  production-simulator) run_production_simulator ;;
  production-device) run_production_device ;;
  all)
    run_dev
    run_production_simulator
    run_production_device
    ;;
  *) fail "unknown part '${PUBLIRA_MOBILE_IOS_TEST_PART}': dev, production-simulator, or production-device" ;;
esac

status_after="$(git status --porcelain --untracked-files=all)"
if [[ "${status_after}" != "${status_before}" ]]; then
  echo "${status_after}" >&2
  fail 'the builds changed files Git tracks or does not ignore'
fi
