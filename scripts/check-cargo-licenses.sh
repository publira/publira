#!/usr/bin/env bash
# check-cargo-licenses.sh — Fail when image-server/Cargo.lock holds a crate that
# offers none of the licenses below, or whose license is not known.
#
#     pnpm scan:cargo-licenses
#
# A crate's license is what crates.io records, read through deps.dev by
# osv-scanner. The native libraries the crates compile are not in the lock file:
# image-server/README.md lists theirs. Add a license here only when it can be
# distributed as part of an Apache-2.0 program. CI runs this script in
# `Scan / Dependencies`.
set -euo pipefail

allowed=(
  Apache-2.0
  BSD-2-Clause
  BSD-3-Clause
  ISC
  MIT
  Unicode-3.0
  Zlib
)

cd "$(git rev-parse --show-toplevel)"
scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT
: > "${scratch}/empty.toml"

# osv-scanner exits 1 for an advisory as well as for a license, so what it
# printed decides; any status above that is a scan that did not run.
status=0
osv-scanner scan source \
  --config "${scratch}/empty.toml" \
  --licenses="$(
    IFS=,
    echo "${allowed[*]}"
  )" \
  --lockfile image-server/Cargo.lock \
  --format json \
  --output-file "${scratch}/licenses.json" \
  --verbosity error || status=$?
if ((status > 1)); then
  echo "osv-scanner exited with ${status}." >&2
  exit "${status}"
fi

violations="$(jq --raw-output '
  .results[].packages[]
  | select((.license_violations // []) | length > 0)
  | "\(.package.name) \(.package.version): \(.license_violations | join(", "))"
' "${scratch}/licenses.json")"
if [[ -n "${violations}" ]]; then
  printf 'Crates without an allowed license:\n%s\n' "${violations}" >&2
  exit 1
fi
echo "Every crate in image-server/Cargo.lock has an allowed license."
