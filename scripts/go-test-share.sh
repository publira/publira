#!/usr/bin/env bash
# go-test-share.sh — Print the import paths of the server packages in one share
# of `Test / Go`, one per line.
#
# Usage: scripts/go-test-share.sh search|api|other [--postgres]
#
# CI runs each share on a runner of its own, and `go test` on one runner keeps
# every core busy, so the shares are balanced by how long their packages take.
# Every package `go test ./...` finds lands in exactly one share: it is placed
# by the first rule below that matches it, and `other` takes whatever none
# does, so a package added later is tested without anyone listing it.
#
#   search  Packages whose tests start an OpenSearch or Elasticsearch node, and
#           the only share whose job builds the images those nodes run on.
#   api     The API packages under api/, of which publicapi and adminapi are
#           the two longest packages of all.
#   other   Everything else.
#
# With --postgres, only the packages of the share whose tests link the
# Testcontainers PostgreSQL module are printed: the ones that can start a
# PostgreSQL container, which CI runs again on the second major it tests. A
# package that mocks the database with sqlmock alone runs the same on either.
set -euo pipefail

usage() {
  echo "usage: $0 search|api|other [--postgres]" >&2
  exit 2
}

share="${1:-}"
case "${share}" in
  search | api | other) ;;
  *) usage ;;
esac
postgres_only=false
case "${2:-}" in
  "") ;;
  --postgres) postgres_only=true ;;
  *) usage ;;
esac

repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}/server"

module="$(go list -m)"

# The helpers that start a node are every exported function in the files of
# internal/testutil that hold them, so a helper added there is found too. A
# package that starts a node some other way lands in another share and still
# passes, but builds both images itself before its first test.
search_helpers="$(
  sed -nE 's/^func ([A-Z][A-Za-z0-9]*)\(.*/\1/p' \
    internal/testutil/searchengine.go \
    internal/testutil/opensearch.go \
    internal/testutil/elasticsearch.go |
    paste -sd '|'
)"
search_packages="$(
  git grep -lE "testutil\.(${search_helpers})\(" -- '*_test.go' |
    xargs -r -n 1 dirname |
    sed "s#^#${module}/#" |
    sort -u
)"

# `go list -test` names the package a test variant is built for in ForTest,
# and the variant's Deps include what its _test.go files import.
postgres_packages=""
if [[ "${postgres_only}" == true ]]; then
  postgres_packages="$(
    go list -test -f '{{if .ForTest}}{{.ForTest}}{{"\t"}}{{join .Deps " "}}{{end}}' ./... |
      awk -F '\t' '$2 ~ /(^| )github\.com\/testcontainers\/testcontainers-go\/modules\/postgres( |$)/ { print $1 }' |
      sort -u
  )"
fi

go list ./... | while read -r package; do
  if [[ "${postgres_only}" == true ]] && ! grep -qxF "${package}" <<< "${postgres_packages}"; then
    continue
  fi
  if grep -qxF "${package}" <<< "${search_packages}"; then
    package_share=search
  elif [[ "${package}" == "${module}/api/"* ]]; then
    package_share=api
  else
    package_share=other
  fi
  if [[ "${package_share}" == "${share}" ]]; then
    echo "${package}"
  fi
done
