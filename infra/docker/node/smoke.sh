#!/usr/bin/env bash
set -euo pipefail

app_name="${PUBLIRA_DOCKER_APP:?Set PUBLIRA_DOCKER_APP to the workspace app name}"
port="${PUBLIRA_DOCKER_PORT:-8080}"
container_name="publira-${app_name}-smoke"

docker rm -f "${container_name}" > /dev/null 2>&1 || true
# Omit --rm so `docker logs` still works if the process exits before smoke finishes.
# Empty host port lets Docker pick a free port (avoids collisions with local :8080 etc.).
docker run -d \
  --name "${container_name}" \
  -p "127.0.0.1::${port}" \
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
if ! curl -fsS "http://127.0.0.1:${host_port}/readyz" | grep '"status":"ok"' > /dev/null; then
  echo "smoke failed: ${app_name} /readyz did not report status ok" >&2
  docker logs "${container_name}" >&2 || true
  exit 1
fi
echo "smoke ok: ${app_name} /livez and /readyz (host port ${host_port})"
