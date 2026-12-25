#!/usr/bin/env bash
# check-dependency-vulns.sh — Fail when pnpm-lock.yaml, mobile/pubspec.lock,
# image-server/Cargo.lock, or the native releases native.env pins hold a
# version with a high or critical advisory that osv-scanner.toml does not
# accept, or accepts past its date.
#
#     pnpm scan:dependencies              # every finding of this checkout
#     pnpm scan:dependencies origin/main  # only what this checkout adds to origin/main
#     pnpm scan:native-libraries          # the native releases alone, critical findings only
#
# Given a base commit, the script scans that commit's lock files too, and a
# finding the base carries as well is a warning: the change did not bring it.
# An expired entry fails either way.
#
# A native release is a tag of a GitHub repository, which OSV has advisories
# for under the ecosystem GIT. The native libraries that come inside a crate
# are scanned as the crate, in Cargo.lock.
#
# osv-scanner applies the IgnoredVulns of an osv-scanner.toml by itself, but
# drops what it ignores from its output, cannot say when an ignore expired,
# and has no severity threshold, so it runs here with an empty configuration
# and scripts/vulns/dependency-vulns.ts reads the findings against osv-scanner.toml.
# CI runs this script in `Scan / Dependencies`, and `Images / Scan` runs it over
# the native releases alone; run it locally before pushing a dependency change.
# The pnpm script uses the workspace's osv-scanner and TOML parser.
set -euo pipefail

lockfiles=(pnpm-lock.yaml mobile/pubspec.lock image-server/Cargo.lock)
native_env=image-server/crates/native-sys/native.env

judge=()
if [[ "${1:-}" == "--native-libraries" ]]; then
  lockfiles=()
  # What holds a release is a critical finding, as for the rest of an image.
  judge=(--critical)
  shift
fi
base="${1:-}"
repo_root="$(git rev-parse --show-toplevel)"
scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT
: > "${scratch}/empty.toml"

# The releases a native.env pins, as a lock file in osv-scanner's own format:
# the repository its Renovate annotation names, at the tag it is pinned to. A
# pin that is not read this way fails the run, or it would go unscanned.
native_lockfile() {
  sed -nE '
    /^# renovate: .*depName=/ {
      N
      s|^.* depName=([^ ]+).*\n[A-Z0-9_]+=([^@]+)@.*$|\1 \2|p
    }' "$1" |
    jq --raw-input --slurp --argjson pins "$(grep -cE '^[A-Z0-9_]+=' "$1")" '
      split("\n") | map(select(. != "") | split(" "))
      | if length != $pins then error("read \(length) of the \($pins) pins of native.env") end
      | {results: [{packages: map({package: {
          ecosystem: "GIT", name: "https://github.com/\(.[0])", version: .[1]
        }})}]}'
}

# osv-scanner exits 1 when it finds anything and 0 when it finds nothing;
# any other status is a scan that did not run, with the reason on stderr.
scan() {
  local root="$1" output="$2" args=() status=0 file
  for file in "${lockfiles[@]}"; do
    if [[ -f "${root}/${file}" ]]; then
      args+=(--lockfile "${root}/${file}")
    fi
  done
  if [[ -f "${root}/${native_env}" ]]; then
    native_lockfile "${root}/${native_env}" > "${output}.native"
    args+=(--lockfile "osv-scanner:${output}.native")
  fi
  if ((${#args[@]} == 0)); then
    echo '{"results": []}' > "${output}"
    return
  fi
  osv-scanner scan source \
    --config "${scratch}/empty.toml" \
    --format json \
    --output-file "${output}" \
    --verbosity error \
    "${args[@]}" || status=$?
  if ((status > 1)); then
    echo "osv-scanner exited with ${status}." >&2
    exit "${status}"
  fi
  # A finding names the file that pins the version, not the one made from it.
  jq --arg made "${output}.native" --arg pins "${root}/${native_env}" \
    '(.results[]?.source | select(.path == $made) | .path) = $pins' \
    "${output}" > "${output}.named"
  mv "${output}.named" "${output}"
}

cd "${repo_root}"
scan "${repo_root}" "${scratch}/head.json"

args=(osv-scanner.toml "${scratch}/head.json" "${judge[@]}")
if [[ -n "${base}" ]]; then
  # The lock files are all the scan reads, so the base needs no checkout of
  # its own: a file the base does not have is left out of its scan.
  for file in "${lockfiles[@]}" "${native_env}"; do
    if git cat-file -e "${base}:${file}" 2> /dev/null; then
      mkdir -p "${scratch}/base/$(dirname "${file}")"
      git show "${base}:${file}" > "${scratch}/base/${file}"
    fi
  done
  scan "${scratch}/base" "${scratch}/base.json"
  args+=(--base "${scratch}/base.json")
fi

node scripts/vulns/dependency-vulns.ts "${args[@]}"
