#!/usr/bin/env bash
# licenses.sh — Write the notices the licenses of the image processing service
# require into a directory the image carries.
#
#   licenses.sh <the repository's LICENSE> <output directory>
#
# The image's Dockerfile runs this in its build stage, in the Cargo workspace
# it has just built: the license files come from the sources the binary was
# compiled from, so a dependency that is added or updated brings its own. It
# fails on a crate whose notice it cannot write.
set -euo pipefail

license="$1"
out="$2"
texts="$(rustc --print sysroot)/share/doc/rust"
host="$(rustc --version --verbose | sed -n 's/^host: //p')"

mkdir -p "${out}"
cp "${license}" "${out}/LICENSE"
cp "${texts}/COPYRIGHT-library.html" "${out}/rust-standard-library.html"

# Every license file of a source tree, under the path it has there. The tree
# of a crate that carries a native library holds that library's as well.
copy_notices() {
  local from="$1" to="$2" file
  (cd "${from}" && find . -type f \( \
    -iname 'licen[cs]e*' -o -iname 'copying*' -o -iname 'copyright*' -o \
    -iname 'notice*' -o -iname 'patents*' -o -iname 'unlicense*' \
    \) ! -name '*.rs' ! -name '*.c' ! -name '*.h' -print0) |
    while IFS= read -r -d '' file; do
      install -D -m 0644 "${from}/${file}" "${to}/${file}"
    done
}

# The crates linked into the binary: neither the build scripts' nor the tests'.
cargo tree --locked --package publira-image-processor --edges normal,no-proc-macro \
  --target "${host}" --prefix none --no-dedupe --format '{p}' |
  awk '{ sub(/^v/, "", $2); print $1 "@" $2 }' | sort -u > /tmp/linked
cargo metadata --locked --format-version 1 --filter-platform "${host}" |
  jq -r --rawfile linked /tmp/linked '
    ($linked | split("\n")) as $linked
    | .packages[]
    | select(.source != null and ("\(.name)@\(.version)" | IN($linked[])))
    | [.name, .version, .license // "UNKNOWN", (.manifest_path | rtrimstr("/Cargo.toml")), (.authors | join(", "))]
    | @tsv' > /tmp/crates

while IFS=$'\t' read -r name version expression source authors; do
  notices="${out}/crates/${name}-${version}"
  copy_notices "${source}" "${notices}"
  if [[ -n "$(find "${notices}" -maxdepth 1 -type f 2> /dev/null)" ]]; then
    continue
  fi
  # A crate published without its license file: its authors, and the text of
  # the license it names.
  if [[ ! -f "${texts}/licenses/${expression}.txt" ]]; then
    echo "ERROR: ${name} ${version} carries no license file, and there is no text for its license, ${expression}." >&2
    exit 1
  fi
  mkdir -p "${notices}"
  {
    printf '%s %s\nLicense: %s\nCopyright (c) %s\n\n' "${name}" "${version}" "${expression}" "${authors:-the ${name} authors}"
    cat "${texts}/licenses/${expression}.txt"
  } > "${notices}/LICENSE"
done < /tmp/crates

# The two releases build.rs downloads, which are in no crate.
for file in libjpeg-turbo/LICENSE.md libjpeg-turbo/README.ijg libheif/COPYING; do
  source="$(find target/release/build -type f -path "*/out/${file}")"
  install -D -m 0644 "${source:?no ${file} in the build}" "${out}/native/${file}"
done

libheif="$(sed -n 's/^LIBHEIF=//p' crates/native-sys/native.env)"
tag="${libheif%%@*}"
cat > "${out}/README" << EOF
publira-image-processor is part of Publira, under the Apache License 2.0 in
LICENSE. This directory holds the notices of what is linked into it:

  crates/                      Rust crates, and the native libraries they carry:
                               libaom, libwebp, and Little CMS
  native/                      libjpeg-turbo and libheif
  rust-standard-library.html   the Rust standard library

This software is based in part on the work of the Independent JPEG Group.

libheif ${tag} is used by this program, and is covered by the GNU Lesser
General Public License, version 3, in native/libheif/COPYING. It is
linked in unmodified. Its source is

  https://github.com/strukturag/libheif/releases/download/${tag}/libheif-${tag#v}.tar.gz
  sha256 ${libheif#*@sha256:}

To run the program with a changed libheif, build it again from its own source:
image-server/ and infra/docker/image-processor/Dockerfile in
https://github.com/publira/publira, at the commit in the image's
org.opencontainers.image.revision label. The release libheif is built from is
named in image-server/crates/native-sys/native.env.
EOF

echo "$(wc -l < /tmp/crates) crates, $(find "${out}" -type f | wc -l) files"
