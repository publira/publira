#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=app-args.sh
source "$(dirname "${BASH_SOURCE[0]}")/app-args.sh"

role="$1"
shift
case "${role}" in
  web | node)
    default_port=3000
    if [[ "${role}" == node ]]; then
      default_port=8080
    fi
    docker_app_args "${default_port}" "$@"
    image="${app_name}"
    args=(--build-arg "APP_NAME=${app_name}" --build-arg "PORT=${port}")
    ;;
  server | publiractl)
    image=publiractl
    if [[ "${role}" == server ]]; then
      image=publira
    fi
    version="${1-${VERSION:-dev}}"
    version="${version#VERSION=}"
    args=(--build-arg "VERSION=${version:-dev}")
    ;;
  *)
    echo "Unknown Docker build role: ${role}" >&2
    exit 2
    ;;
esac

exec docker build -f "infra/docker/${role}/Dockerfile" "${args[@]}" -t "publira/${image}:local" .
