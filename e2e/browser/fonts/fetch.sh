#!/usr/bin/env bash
# fetch.sh — Put the font package the browser image installs beside this script.
#
# `../Dockerfile` runs it in the image build, and CI runs it on the runner
# before the build, where the package comes from a cache. A package that is
# already here with the pinned content is left as it is, so the build downloads
# nothing when CI provided it.
set -euo pipefail

# From the `noble` release pocket, which is frozen at release, so the file
# stays in the archive. The screenshot baselines are drawn with these bytes:
# moving the pin means retaking every one of them in the same commit.
readonly url="http://archive.ubuntu.com/ubuntu/pool/main/f/fonts-noto-cjk/fonts-noto-cjk_20230817+repack1-3_all.deb"
readonly sha256="7d64b985f6fe128c99eae5610d5c047338e572bdcfb2bb09736be01b824a7f6c"

package="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fonts-noto-cjk.deb"

verify() {
  echo "${sha256}  $1" | sha256sum --check --status
}

if [[ -f "${package}" ]] && verify "${package}"; then
  echo "fonts-noto-cjk is already at ${package}"
  exit 0
fi

# The speed limit gives up on a connection that has stalled, not on a slow one.
curl -fsSL --retry 5 --retry-all-errors --connect-timeout 10 \
  --speed-limit 1000 --speed-time 30 -o "${package}.partial" "${url}"
if ! verify "${package}.partial"; then
  echo "ERROR: ${url} does not have the pinned SHA-256 ${sha256}" >&2
  rm -f "${package}.partial"
  exit 1
fi
mv "${package}.partial" "${package}"
echo "fonts-noto-cjk downloaded to ${package}"
