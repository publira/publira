#!/usr/bin/env bash

docker_app_args() {
  local default_port="$1"
  shift

  local argument
  local positional=()
  app_name="${APP_NAME:-}"
  port="${PORT:-}"
  for argument in "$@"; do
    case "${argument}" in
      APP_NAME=*) app_name="${argument#APP_NAME=}" ;;
      PORT=*) port="${argument#PORT=}" ;;
      *) positional+=("${argument}") ;;
    esac
  done

  app_name="${positional[0]-${app_name}}"
  port="${positional[1]-${port}}"
  if [[ -z "${app_name}" || -n "${positional[2]+present}" ]]; then
    echo 'Specify an app name and an optional port.' >&2
    return 2
  fi
  port="${port:-${default_port}}"
}
