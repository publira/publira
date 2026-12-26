#!/usr/bin/env bash
# Convert a JPEG to WebP and to AVIF through the image, so that one whose
# encoder is missing or does not run on this architecture fails here. The other
# codecs are checked by the service itself, which does not start without them.
set -euo pipefail

container_name="publira-image-processor-smoke"
scratch="$(mktemp -d)"

docker rm -f "${container_name}" > /dev/null 2>&1 || true
cleanup() {
  docker rm -f "${container_name}" > /dev/null 2>&1 || true
  rm -rf "${scratch}"
}
trap cleanup EXIT
fail() {
  echo "smoke failed: image-processor $1" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
}

# Read-only and without capabilities: the service writes nothing.
docker run -d --name "${container_name}" --read-only --cap-drop ALL \
  -p "127.0.0.1::8090" publira/image-processor:local
host_port="$(docker port "${container_name}" 8090 | awk -F: 'NR==1 { print $NF }')"
[[ -n "${host_port}" ]] || fail "has no host port"
address="http://127.0.0.1:${host_port}"

ready=""
for _ in $(seq 1 30); do
  if ready="$(curl -fsS "${address}/readyz" 2> /dev/null)"; then
    break
  fi
  sleep 1
done
grep -q '"status":"ok"' <<< "${ready}" || fail "/readyz did not report status ok"
docker exec "${container_name}" /app/publira-image-processor healthcheck ||
  fail "did not pass its own healthcheck"

# convert <WEBP|AVIF>: the first 12 bytes of the rendition, in hex.
convert() {
  printf '{"original": "%s", "contentType": "image/jpeg", "format": "OUTPUT_FORMAT_%s", "width": 200}' \
    "$(base64 -w 0 crates/image-codec/fixtures/originals/photo.jpg)" "$1" > "${scratch}/request.json"
  pnpm --silent buf curl --protocol connect --schema proto --data "@${scratch}/request.json" \
    "${address}/publira.image.v1.ImageConverterService/ConvertImage" |
    jq -r .image | base64 -d | head -c 12 | od -An -tx1 | tr -d ' \n'
}

# RIFF, a length, WEBP; and a box length, ftyp, avif.
[[ "$(convert WEBP)" =~ ^52494646.{8}57454250$ ]] || fail "did not convert a JPEG to WebP"
[[ "$(convert AVIF)" =~ ^.{8}6674797061766966$ ]] || fail "did not convert a JPEG to AVIF"

docker cp "${container_name}:/app/licenses" "${scratch}/licenses" > /dev/null
for notice in LICENSE README native/libjpeg-turbo/LICENSE.md native/libheif/COPYING \
  native/libde265/COPYING native/libjxl/LICENSE native/highway/LICENSE native/brotli/LICENSE; do
  [[ -s "${scratch}/licenses/${notice}" ]] || fail "carries no /app/licenses/${notice}"
done
echo "smoke ok: image-processor converted a JPEG to WebP and to AVIF (host port ${host_port})"
