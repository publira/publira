#!/bin/sh
# Run by Xcode as the Runner target's first build phase. Stops a build whose
# identity was not generated from an app manifest, was generated into a
# directory Xcode does not read, or, for a production build, names another
# tenant than the PUBLIRA_TENANT_HOST the app connects to, connects to no
# https:// origin, or is given PUBLIRA_SESSION_TOKEN. A signed production
# release also needs the team generated from PUBLIRA_IOS_DEVELOPMENT_TEAM.
set -eu

mobile_dir="$(cd "${SRCROOT}/.." && pwd -P)"
generate="in mobile/: dart run scripts/app_manifest.dart --generate [<manifest>]"

# Xcode reports a line starting with "error:" as a build error.
fail() {
  echo "error: $*" >&2
  exit 1
}

if [ -z "${PUBLIRA_BUNDLE_IDENTIFIER:-}" ]; then
  fail "${mobile_dir}/.generated/App.xcconfig does not exist. Generate it from an app manifest, ${generate}"
fi

# An xcconfig can include only a fixed path, so the directory the variable
# names reaches Gradle but not Xcode.
named="${PUBLIRA_MOBILE_GENERATED_DIR:-}"
if [ -n "${named}" ]; then
  case "${named}" in
    /*) ;;
    *) named="${mobile_dir}/${named}" ;;
  esac
  if [ "$(cd "${named}" 2> /dev/null && pwd -P)" != "$(cd "${mobile_dir}/.generated" && pwd -P)" ]; then
    fail "Xcode reads the build configuration from ${mobile_dir}/.generated only, not from PUBLIRA_MOBILE_GENERATED_DIR=${PUBLIRA_MOBILE_GENERATED_DIR}. Unset the variable and generate again, ${generate}"
  fi
fi

# A production build is checked here as `pnpm mobile:build` checks it, so a
# direct `flutter build` makes no store binary the task would refuse.
# DART_DEFINES holds the entries of a --dart-define-from-file as well, before
# the --dart-define ones, which win.
case "${CONFIGURATION}" in
  *-production)
    tenant_host=""
    base_url=""
    session_token=""
    for define in $(printf '%s' "${DART_DEFINES:-}" | tr ',' ' '); do
      decoded="$(printf '%s' "${define}" | openssl base64 -d -A)"
      case "${decoded}" in
        PUBLIRA_TENANT_HOST=*) tenant_host="${decoded#PUBLIRA_TENANT_HOST=}" ;;
        PUBLIRA_BASE_URL=*) base_url="${decoded#PUBLIRA_BASE_URL=}" ;;
        PUBLIRA_SESSION_TOKEN | PUBLIRA_SESSION_TOKEN=*) session_token=given ;;
      esac
    done
    # A store binary is pinned to one tenant: the domain its Universal Links
    # claim and the tenant the app asks the API about have to be the same.
    if [ "${tenant_host}" != "${PUBLIRA_ASSOCIATED_DOMAIN}" ]; then
      fail "Production builds require --dart-define=PUBLIRA_TENANT_HOST=${PUBLIRA_ASSOCIATED_DOMAIN}, the tenant.host of the app manifest"
    fi
    # The app's default is a loopback stack no reader's device has, and it
    # puts /rpc and /images on the origin alone.
    host="${base_url#https://}"
    host="${host%/}"
    case "${base_url}" in
      https://*) ;;
      *) host="" ;;
    esac
    case "${host}" in
      "" | */* | *[?#@]*)
        fail "Production builds require --dart-define=PUBLIRA_BASE_URL=https://<host>, the origin the deployment serves the tenant site on"
        ;;
    esac
    # A screenshot build starts signed in as the account the token belongs
    # to, which a store binary would sign every reader in as.
    if [ -n "${session_token}" ]; then
      fail "Production builds refuse PUBLIRA_SESSION_TOKEN, which signs every reader in as one account"
    fi
    ;;
esac

# A store build is signed under the tenant's team, never under whichever team
# Flutter picks from the keychain when the project names none.
if [ "${CONFIGURATION}" = Release-production ] &&
  [ "${PLATFORM_NAME:-}" = iphoneos ] &&
  [ "${CODE_SIGNING_ALLOWED:-YES}" != NO ] &&
  [ -z "${PUBLIRA_DEVELOPMENT_TEAM:-}" ]; then
  fail "Production release builds are signed under the tenant's Apple Developer team; export PUBLIRA_IOS_DEVELOPMENT_TEAM and generate again, ${generate}"
fi
