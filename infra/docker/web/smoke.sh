#!/usr/bin/env bash
set -euo pipefail

app_name="${PUBLIRA_DOCKER_APP:?Set PUBLIRA_DOCKER_APP to the workspace app name}"
port="${PUBLIRA_DOCKER_PORT:-3000}"
container_name="publira-${app_name}-smoke"

docker rm -f "${container_name}" > /dev/null 2>&1 || true
# The server's image routes resize images, so `next.config.ts` keeps sharp out
# of the standalone output. distroless has no shell to run `find` in, so the
# filesystem is read through `docker export`.
created="$(docker create "publira/${app_name}:local")"
if docker export "${created}" | tar -t | grep -E 'node_modules/(sharp|@img)(/|$)|\.pnpm/(sharp@|@img\+)'; then
  docker rm "${created}" > /dev/null
  echo "smoke failed: ${app_name} carries sharp" >&2
  exit 1
fi
docker rm "${created}" > /dev/null
# Omit --rm so `docker logs` still works if the process exits before smoke finishes.
# Empty host port lets Docker pick a free port (avoids collisions with local :3000 etc.).
# web-admin refuses to start without PUBLIRA_WEB_SERVICE_TOKEN and web-platform
# without PUBLIRA_PLATFORM_SERVICE_TOKEN; /livez never reaches the server,
# so any value lets them come up.
docker run -d \
  --name "${container_name}" \
  -p "127.0.0.1::${port}" \
  -e PNCH_REDIS_URL=disabled \
  -e PUBLIRA_WEB_SERVICE_TOKEN=smoke \
  -e PUBLIRA_PLATFORM_SERVICE_TOKEN=smoke \
  "publira/${app_name}:local"
cleanup() { docker rm -f "${container_name}" > /dev/null 2>&1 || true; }
trap cleanup EXIT
host_port="$(docker port "${container_name}" "${port}" | awk -F: 'NR==1 { print $NF }')"
if [ -z "${host_port}" ]; then
  echo "smoke failed: could not resolve host port for ${container_name}" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
fi
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${host_port}/livez" | grep -x 'ok' > /dev/null; then
    break
  fi
  sleep 1
done
if ! curl -fsS "http://127.0.0.1:${host_port}/livez" | grep -x 'ok' > /dev/null; then
  echo "smoke failed: ${app_name} /livez did not become ready" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
fi
# Without sharp the optimizer cannot encode, so it must never be entered.
status="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${host_port}/_next/image?url=%2Ffavicon.ico&w=64&q=75")"
if [ "${status}" != "404" ]; then
  echo "smoke failed: ${app_name} /_next/image answered ${status}, want 404" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
fi
# The edges this repository documents reuse an idle connection for up to 120
# seconds, so the app has to be the last to close it.
keep_alive="$(curl -sS -o /dev/null -D - "http://127.0.0.1:${host_port}/livez" | tr -d '\r' | sed -n 's/^keep-alive: timeout=\([0-9]*\).*/\1/Ip')"
if [ "${keep_alive:-0}" -le 120 ]; then
  echo "smoke failed: ${app_name} keeps an idle connection for ${keep_alive:-0} seconds, want more than 120" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
fi
echo "smoke ok: ${app_name} carries no sharp, /livez is ok, /_next/image is 404, idle connections are kept ${keep_alive}s (host port ${host_port})"
