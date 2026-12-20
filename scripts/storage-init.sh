#!/usr/bin/env bash
# storage-init.sh — Idempotently creates PUBLIRA_S3_BUCKET via aws-cli and saves
# it as the platform's object store with `publiractl storage set`, in the
# database PUBLIRA_PLATFORM_DB_URL names.
#
# The servers read the object store from platform_storage_config rather than
# from their environment, so a local database has to name the bucket this
# creates. The row signs with the ambient credential (AWS_ACCESS_KEY_ID and
# AWS_SECRET_ACCESS_KEY), which each process finds for itself.
#
# The script is designed to be called from `pnpm init:storage` and
# is safe to run repeatedly (idempotent).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v aws > /dev/null 2>&1; then
  echo "aws CLI is required (Dev Container: devcontainer feature aws-cli)" >&2
  exit 1
fi

bucket="${PUBLIRA_S3_BUCKET:?PUBLIRA_S3_BUCKET is required}"
region="${AWS_REGION:-us-east-1}"
force_path_style="${PUBLIRA_S3_FORCE_PATH_STYLE:-false}"
endpoint="${PUBLIRA_S3_ENDPOINT:-}"
path_style=false
if [[ "${force_path_style}" == "true" ]]; then
  path_style=true
fi
endpoint_args=()
# storage set keeps every saved setting no flag names, so each one this script
# owns is named, empty where it is unset: the bucket is signed with the ambient
# credential and served through publira server alone.
set_args=(
  --backend s3
  --bucket "${bucket}"
  --region "${region}"
  --endpoint "${endpoint}"
  --force-path-style="${path_style}"
  --public-base-url ""
  --access-key-id ""
)
if [[ -n "${endpoint}" ]]; then
  endpoint_args=(--endpoint-url "${endpoint}")
fi

# save_platform_storage points platform_storage_config at the bucket. A save
# of what is already saved changes nothing, so a rerun leaves every running
# server's client as it is. `go run` caches the binary it builds, so a rerun
# does not compile it again. A caller that already has a built publiractl
# names it in PUBLIRA_PUBLIRACTL instead: on a machine whose Go build cache is
# cold, as on a CI job that received its binaries rather than building them,
# `go run` compiles for most of a minute.
save_platform_storage() {
  if [[ -n "${PUBLIRA_PUBLIRACTL:-}" ]]; then
    "${PUBLIRA_PUBLIRACTL}" storage set "${set_args[@]}"
  else
    go -C "${repo_root}/server" run ./cmd/publiractl storage set "${set_args[@]}"
  fi
}

# The Dev Container runs this from postCreate (`pnpm run setup`), where
# compose `depends_on` only orders startup and does not wait for the
# RustFS healthcheck. Retry for a bounded window, then let the last
# attempt fail loudly with the real error.
deadline=$((SECONDS + 30))
while ((SECONDS < deadline)); do
  if aws s3api head-bucket --bucket "${bucket}" "${endpoint_args[@]}" 2> /dev/null; then
    echo "storage initialized successfully (bucket=${bucket} already exists)"
    save_platform_storage
    exit 0
  fi
  if aws s3 mb "s3://${bucket}" "${endpoint_args[@]}" 2> /dev/null; then
    echo "storage initialized successfully (bucket=${bucket} created)"
    save_platform_storage
    exit 0
  fi
  sleep 1
done

aws s3 mb "s3://${bucket}" "${endpoint_args[@]}"
echo "storage initialized successfully (bucket=${bucket} created)"
save_platform_storage
