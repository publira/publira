#!/usr/bin/env bash
# check-proto-compat.sh — Fail when proto/ breaks the API of the newest release,
# as `buf breaking` judges it with the rules in buf.yaml.
#
# The web apps and `publira server` of a release work with those of the release
# before it, in either direction, so what a branch changes in proto/ has to keep
# accepting and answering what the newest release sends and reads. From 1.0.0
# the public API keeps more than that, as proto/README.md describes. The tags are
# read from the repository the releases are published from rather than from the
# local clone, so the check runs the same from a shallow CI checkout, from a
# fork, and from a clone that never fetched them. CI runs this script in `Check`.
set -euo pipefail

repository="https://github.com/publira/publira.git"

# buf.yaml sits at the repository root, so the check reads the same from any
# directory.
repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}"

work="$(mktemp -d)"
running=""
cleanup() {
  if [[ -n "${running}" ]]; then
    kill "${running}" 2> /dev/null || true
    wait "${running}" 2> /dev/null || true
  fi
  rm -rf "${work}"
}
trap cleanup EXIT

readonly attempts=3

# Runs `git` with the arguments after $1, for at most $1 seconds. `timeout`
# makes a process group of its own and ends all of it: git's transport helper
# outlives a git that is killed alone, and keeps the stalled connection open.
# Ctrl-C does not reach that group, so it runs in the background, where `wait`
# lets the script end at once and `cleanup` ends git.
limited_git() {
  local limit="$1" status=0
  shift
  timeout --kill-after=10 "${limit}" git "$@" &
  running=$!
  wait "${running}" || status=$?
  running=""
  return "${status}"
}

# Runs the command after $1 until it succeeds, at most `attempts` times, backing
# off between attempts; $1 names the git command, for the messages.
retry() {
  local what="$1" attempt
  shift
  for ((attempt = 1; ; attempt++)); do
    "$@" && return 0
    if ((attempt == attempts)); then
      echo "Could not reach github.com: \`${what}\` failed or stalled ${attempts} times. proto/ was not compared with the previous release." >&2
      exit 1
    fi
    echo "\`${what}\` failed or stalled (attempt ${attempt} of ${attempts}); trying again in $((attempt * 5))s." >&2
    sleep $((attempt * 5))
  done
}

list_tags() {
  limited_git 30 ls-remote --tags --refs "${repository}" 'v*' > "${work}/tags"
}

# Starts from an empty repository each time, because a git that was killed can
# leave a lock file behind that fails the next fetch.
fetch_previous() {
  rm -rf "${work}/previous"
  git init --quiet --bare "${work}/previous" || return
  limited_git 90 -C "${work}/previous" fetch --quiet --depth 1 "${repository}" \
    "refs/tags/${previous}:refs/tags/${previous}"
}

retry "git ls-remote" list_tags

# A tag with a suffix is a prerelease, which no release has to keep working with.
previous="$(sed -n 's#^.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p' "${work}/tags" |
  sort -V | tail -n 1)"
if [[ -z "${previous}" ]]; then
  echo "${repository} has no release tag, so there is no API to keep." >&2
  exit 1
fi

# Fetched here rather than by buf, whose own fetch has no time limit, and whose
# failure would have to be told apart from an incompatible proto/ to be retried.
retry "git fetch" fetch_previous
against="${work}/previous#format=git,tag=${previous}"

format=()
if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
  format=(--error-format=github-actions)
fi

buf breaking --against "${against}" "${format[@]}"

# From 1.0.0 the public API only grows: a reader's installed app stays on the
# release it was built from, so nothing that publira.v1, or a publira.types.v1
# message it carries, sent or read in a 1.x release may go, even once the newer
# releases stop using it. buf.yaml lets a reserved field, an enum value, an RPC,
# and a service go, which is enough for the processes released together, so the
# public packages are held to the rules below as well. Each release compared
# with the one before holds every 1.x release to the API of 1.0.0. Before 1.0.0,
# publira.v1 is held to buf.yaml alone.
if [[ "${previous}" != v0.* ]]; then
  public_api_rules='{"version":"v2","modules":[{"path":"proto"}],"breaking":{"use":["FIELD_NO_DELETE","ENUM_VALUE_NO_DELETE","RPC_NO_DELETE","PACKAGE_SERVICE_NO_DELETE"]}}'
  buf breaking --against "${against}" \
    --config "${public_api_rules}" \
    --path proto/publira/v1 --path proto/publira/types/v1 "${format[@]}"
fi

echo "proto/: compatible with ${previous}."
