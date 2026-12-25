#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

ensure_run_dirs
join_e2e_lease
# Every app is tried even when one survives, so a single stubborn process does
# not leave the rest running.
status=0
for app in web-platform web-admin web-storefront worker email-renderer server image-processor sign-in-provider stripe paidy payjp paypay stores google-tag-gateway webhook-receiver; do
  stop_pid_file "${app}" || status=1
done
remove_server_container
exit "${status}"
