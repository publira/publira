#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${CI:-}" ]]; then
  exec pnpm --dir e2e exec playwright install --with-deps chromium
fi
exec pnpm --dir e2e exec playwright install chromium
