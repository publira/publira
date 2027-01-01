#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo 'Docker builds read their inputs from PUBLIRA_DOCKER_APP, PUBLIRA_DOCKER_PORT, and PUBLIRA_DOCKER_VERSION.' >&2
  exit 2
fi
role="$1"
case "${role}" in
  web | node)
    image="${PUBLIRA_DOCKER_APP:?Set PUBLIRA_DOCKER_APP to the workspace app name}"
    target="APP_NAME=${image}"
    default_port=3000
    if [[ "${role}" == node ]]; then
      target="APP_PATH=apps/${image}"
      default_port=8080
    fi
    args=(--build-arg "${target}" --build-arg "PORT=${PUBLIRA_DOCKER_PORT:-${default_port}}")
    ;;
  server | publiractl)
    image=publiractl
    if [[ "${role}" == server ]]; then
      image=publira
    fi
    args=(--build-arg "VERSION=${PUBLIRA_DOCKER_VERSION:-dev}")
    ;;
  image-processor)
    image="image-processor"
    args=()
    ;;
  *)
    echo "Unknown Docker build role: ${role}" >&2
    exit 2
    ;;
esac

exec docker build -f "infra/docker/${role}/Dockerfile" "${args[@]}" -t "publira/${image}:local" .
