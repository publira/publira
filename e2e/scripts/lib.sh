#!/usr/bin/env bash
# Shared helpers for E2E lifecycle scripts.
# shellcheck shell=bash disable=SC2034 # read by scripts that source this file

set -euo pipefail

PUBLIRA_E2E_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUBLIRA_E2E_DIR="$(cd "${PUBLIRA_E2E_SCRIPTS_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${PUBLIRA_E2E_DIR}/.." && pwd)"

# Capture before defaults so we can tell "caller set PUBLIRA_E2E_RUN_DIR" from "unset".
_E2E_RUN_DIR_FROM_ENV="${PUBLIRA_E2E_RUN_DIR-}"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-publira-e2e}"
export COMPOSE_FILE="${COMPOSE_FILE:-${PUBLIRA_E2E_DIR}/compose.yaml}"

# Host ports published by e2e/compose.yaml
export PUBLIRA_E2E_POSTGRES_PORT="${PUBLIRA_E2E_POSTGRES_PORT:-5433}"
export PUBLIRA_E2E_REDIS_PORT="${PUBLIRA_E2E_REDIS_PORT:-6380}"
export PUBLIRA_E2E_RUSTFS_PORT="${PUBLIRA_E2E_RUSTFS_PORT:-9003}"
export PUBLIRA_E2E_MAILPIT_SMTP_PORT="${PUBLIRA_E2E_MAILPIT_SMTP_PORT:-1026}"
export PUBLIRA_E2E_MAILPIT_HTTP_PORT="${PUBLIRA_E2E_MAILPIT_HTTP_PORT:-8026}"

export PUBLIRA_E2E_WEB_STOREFRONT_PORT="${PUBLIRA_E2E_WEB_STOREFRONT_PORT:-3000}"
export PUBLIRA_E2E_WEB_ADMIN_PORT="${PUBLIRA_E2E_WEB_ADMIN_PORT:-4000}"
export PUBLIRA_E2E_WEB_PLATFORM_PORT="${PUBLIRA_E2E_WEB_PLATFORM_PORT:-4100}"
export PUBLIRA_E2E_PUBLIC_API_PORT="${PUBLIRA_E2E_PUBLIC_API_PORT:-8000}"
export PUBLIRA_E2E_WORKER_PORT="${PUBLIRA_E2E_WORKER_PORT:-8003}"
export PUBLIRA_E2E_IMAGE_PROCESSOR_PORT="${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT:-8090}"
export PUBLIRA_E2E_EMAIL_RENDERER_PORT="${PUBLIRA_E2E_EMAIL_RENDERER_PORT:-8300}"
# The stand-in for the system a tenant runs behind a webhook endpoint, over
# plain HTTP and over https.
export PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT="${PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT:-8700}"
export PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT="${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT:-8701}"
# The emulators of the services outside the stack, one row each:
#
#   <name> <port variable>=<default port>
#
# `<name>` is the emulator's service in compose.yaml, which takes the port from
# the variable alone, so the default is written here and nowhere else.
E2E_EMULATORS=(
  "disposable-email-domains PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT=8400"
  "apple-sign-in PUBLIRA_E2E_APPLE_SIGN_IN_PORT=8410"
  "google-sign-in PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT=8420"
  "microsoft-sign-in PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT=8430"
  "stripe PUBLIRA_E2E_STRIPE_PORT=8500"
  "google-tag-gateway PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT=8600"
  "paidy PUBLIRA_E2E_PAIDY_PORT=8800"
  "payjp PUBLIRA_E2E_PAYJP_PORT=8900"
  "paypay PUBLIRA_E2E_PAYPAY_PORT=8910"
  "app-store PUBLIRA_E2E_APP_STORE_PORT=8920"
  "google-play PUBLIRA_E2E_GOOGLE_PLAY_PORT=8930"
)

# Exports the port variables of E2E_EMULATORS, and sets what the scripts read
# off the table: the names, the ports, and whether all of them are the
# defaults.
_e2e_read_emulators() {
  local row name port variable
  E2E_EMULATOR_NAMES=()
  E2E_EMULATOR_PORTS=()
  _e2e_emulator_ports_are_default=1
  for row in "${E2E_EMULATORS[@]}"; do
    read -r name port <<< "${row}"
    variable="${port%%=*}"
    export "${variable}=${!variable:-${port#*=}}"
    E2E_EMULATOR_NAMES+=("${name}")
    E2E_EMULATOR_PORTS+=("${!variable}")
    if [[ "${!variable}" != "${port#*=}" ]]; then
      _e2e_emulator_ports_are_default=0
    fi
  done
}
_e2e_read_emulators
# Traefik entrypoint. `/images` belongs to the server and everything else to
# web-storefront, so the browser can reach both from one origin the way the Dev
# Container edge serves them.
export PUBLIRA_E2E_EDGE_PORT="${PUBLIRA_E2E_EDGE_PORT:-3080}"
# The pinned browser the screenshot projects connect to, so a baseline taken
# here and the comparison run on CI are rasterized by the same fonts.
export PUBLIRA_E2E_BROWSER_PORT="${PUBLIRA_E2E_BROWSER_PORT:-3090}"
# OpenSearch, published only by a run on that search backend (below).
export PUBLIRA_E2E_OPENSEARCH_PORT="${PUBLIRA_E2E_OPENSEARCH_PORT:-9201}"
# Jaeger's OTLP intake and its query API, published only by a run that traces
# (below).
export PUBLIRA_E2E_JAEGER_OTLP_PORT="${PUBLIRA_E2E_JAEGER_OTLP_PORT:-4319}"
export PUBLIRA_E2E_JAEGER_QUERY_PORT="${PUBLIRA_E2E_JAEGER_QUERY_PORT:-16687}"

export PUBLIRA_DB_URL="${PUBLIRA_DB_URL:-postgres://postgres:password@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable}"
# Always the E2E PostgreSQL, the same server PUBLIRA_DB_URL migrates. Do not
# inherit an ambient role URL: the devcontainer exports each of them on
# db:5432, so an inherited one would run the API and the worker on the
# development database while the suite migrates and asserts on this one.
export PUBLIRA_PUBLIC_DB_URL="postgres://publira_public:publicpass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
export PUBLIRA_ADMIN_DB_URL="postgres://publira_admin:adminpass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
export PUBLIRA_PLATFORM_DB_URL="postgres://publira_platform:platformpass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
export PUBLIRA_WORKER_DB_URL="postgres://publira_outbox:outboxpass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
export PUBLIRA_TICKER_DB_URL="postgres://publira_ticker:tickerpass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
export PUBLIRA_CONTENT_STATS_DB_URL="postgres://publira_content_stats:contentstatspass@127.0.0.1:${PUBLIRA_E2E_POSTGRES_PORT}/publira?sslmode=disable"
# Always the E2E compose Redis. Do not inherit ambient PUBLIRA_REDIS_URL — the
# devcontainer / `pnpm dev:all` value is redis://redis:6379 and would serve
# another build's cached HTML (login then hangs waiting to hydrate).
export PUBLIRA_REDIS_URL="redis://127.0.0.1:${PUBLIRA_E2E_REDIS_PORT}"
# The same Redis, under the name @publira/next-cache-handlers reads in the apps.
export PNCH_REDIS_URL="${PUBLIRA_REDIS_URL}"
export PUBLIRA_S3_BUCKET="${PUBLIRA_S3_BUCKET:-publira}"

# Same reasoning as PUBLIRA_REDIS_URL: the devcontainer exports
# PUBLIRA_S3_ENDPOINT=http://rustfs:9000, so an inherited value would store
# E2E uploads in the dev stack's RustFS (and is unreachable once it is down).
export PUBLIRA_S3_ENDPOINT="http://127.0.0.1:${PUBLIRA_E2E_RUSTFS_PORT}"
export PUBLIRA_S3_FORCE_PATH_STYLE="true"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-publira}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-publirapass}"
# `/rpc` on publira server, which every app dials: one process carries all
# three Connect namespaces there, on the port the edge forwards to as well.
export PUBLIRA_GRPC_URL="${PUBLIRA_GRPC_URL:-http://127.0.0.1:${PUBLIRA_E2E_PUBLIC_API_PORT}/rpc}"
# Every app is opened through the edge, like a deployment serves them: the
# images they render are `/images` on their own origin, and every tenant host is
# stored with this port.
export PUBLIRA_E2E_WEB_STOREFRONT_BASE_URL="${PUBLIRA_E2E_WEB_STOREFRONT_BASE_URL:-http://localhost:${PUBLIRA_E2E_EDGE_PORT}}"
export PUBLIRA_E2E_WEB_ADMIN_BASE_URL="${PUBLIRA_E2E_WEB_ADMIN_BASE_URL:-http://admin.localhost:${PUBLIRA_E2E_EDGE_PORT}}"
export PUBLIRA_E2E_WEB_PLATFORM_BASE_URL="${PUBLIRA_E2E_WEB_PLATFORM_BASE_URL:-http://platform.localhost:${PUBLIRA_E2E_EDGE_PORT}}"
export PUBLIRA_E2E_PUBLIC_API_BASE_URL="${PUBLIRA_E2E_PUBLIC_API_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_PUBLIC_API_PORT}/rpc}"
# Mailpit's HTTP API. A spec reads the confirmation link out of the message a
# flow mailed, because the database keeps only the token's hash.
export PUBLIRA_E2E_MAILPIT_BASE_URL="${PUBLIRA_E2E_MAILPIT_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_MAILPIT_HTTP_PORT}}"
# The sign-in providers' emulators, which a spec signs the ID tokens it posts
# with, and the one that serves the disposable email domain list.
export PUBLIRA_E2E_APPLE_SIGN_IN_BASE_URL="${PUBLIRA_E2E_APPLE_SIGN_IN_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_APPLE_SIGN_IN_PORT}}"
export PUBLIRA_E2E_GOOGLE_SIGN_IN_BASE_URL="${PUBLIRA_E2E_GOOGLE_SIGN_IN_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT}}"
export PUBLIRA_E2E_MICROSOFT_SIGN_IN_BASE_URL="${PUBLIRA_E2E_MICROSOFT_SIGN_IN_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT}}"
export PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_BASE_URL="${PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_PORT}}"
# The Stripe emulator, which a spec registers the storefront's webhook with.
export PUBLIRA_E2E_STRIPE_BASE_URL="${PUBLIRA_E2E_STRIPE_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_STRIPE_PORT}}"
# The Paidy emulator, which serves the fake of Paidy Checkout a spec routes the
# storefront's request for the script to.
export PUBLIRA_E2E_PAIDY_BASE_URL="${PUBLIRA_E2E_PAIDY_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_PAIDY_PORT}}"
# The PAY.JP and PayPay emulators, which a spec registers the storefront's
# webhook URL with.
export PUBLIRA_E2E_PAYJP_BASE_URL="${PUBLIRA_E2E_PAYJP_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_PAYJP_PORT}}"
export PUBLIRA_E2E_PAYPAY_BASE_URL="${PUBLIRA_E2E_PAYPAY_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_PAYPAY_PORT}}"
# The App Store and Google Play emulators, which a spec asks for the keys a
# tenant stores and for what the store hands the app once a reader has paid.
export PUBLIRA_E2E_APP_STORE_BASE_URL="${PUBLIRA_E2E_APP_STORE_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_APP_STORE_PORT}}"
export PUBLIRA_E2E_GOOGLE_PLAY_BASE_URL="${PUBLIRA_E2E_GOOGLE_PLAY_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_PLAY_PORT}}"
# The emulator of Google's tag gateway, which a spec reads what the storefront
# forwarded from.
export PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_BASE_URL="${PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT}}"
# The image processing service, which a spec sends conversions of its own to.
export PUBLIRA_E2E_IMAGE_PROCESSOR_BASE_URL="${PUBLIRA_E2E_IMAGE_PROCESSOR_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}}"
export PUBLIRA_E2E_WEBHOOK_RECEIVER_BASE_URL="${PUBLIRA_E2E_WEBHOOK_RECEIVER_BASE_URL:-http://127.0.0.1:${PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT}}"
export PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_BASE_URL="${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_BASE_URL:-https://127.0.0.1:${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT}}"
# Built from the port like the rest, so a second stack's screenshot projects
# reach that stack's browser rather than the first one's.
export PUBLIRA_E2E_BROWSER_WS_ENDPOINT="${PUBLIRA_E2E_BROWSER_WS_ENDPOINT:-ws://127.0.0.1:${PUBLIRA_E2E_BROWSER_PORT}}"

# The catalog search engine the run saves for the stack: `sql` unless the run
# selects `opensearch` (`pnpm e2e:search` does). The engine is a platform
# setting, so db-setup.sh saves it with `publiractl search set` and no process
# is handed it in its environment. PUBLIRA_E2E_OPENSEARCH_URL is always derived
# from the port, never inherited, so a run cannot be pointed at an engine it
# neither started nor seeded. The engine is in the compose file's `search`
# profile, so the selection is also what starts it.
_e2e_compose_profiles=()
export PUBLIRA_E2E_SEARCH_BACKEND="${PUBLIRA_E2E_SEARCH_BACKEND:-sql}"
case "${PUBLIRA_E2E_SEARCH_BACKEND}" in
  sql)
    unset PUBLIRA_E2E_OPENSEARCH_URL
    ;;
  opensearch)
    export PUBLIRA_E2E_OPENSEARCH_URL="http://127.0.0.1:${PUBLIRA_E2E_OPENSEARCH_PORT}"
    _e2e_compose_profiles+=(search)
    ;;
  *)
    printf '[e2e] ERROR: PUBLIRA_E2E_SEARCH_BACKEND %s names no search backend; use sql or opensearch\n' \
      "${PUBLIRA_E2E_SEARCH_BACKEND}" >&2
    exit 2
    ;;
esac

# Whether the stack's processes trace: `off` unless the run selects `on`
# (`pnpm e2e:tracing` does). The OpenTelemetry variables are always derived
# from this, never inherited: the devcontainer sets PUBLIRA_TRACING_ENABLED and
# its OTLP endpoint for `pnpm dev:all`, which would send this stack's spans to the
# dev stack's Jaeger. On `on` they name the Jaeger in the compose file's
# `tracing` profile, which the selection also starts, and every root span is
# sampled, so the trace a spec looks for is never one the sampler dropped.
#
# Under `next dev` (PUBLIRA_E2E_WEB_MODE=dev), tracing changes what
# web-storefront logs: Next.js warns "Unexpected root span type
# 'ResolveMetadata.generateMetadata'" on a cold render (vercel/next.js#91831),
# which its server log check accepts only on `on`.
export PUBLIRA_E2E_TRACING="${PUBLIRA_E2E_TRACING:-off}"
case "${PUBLIRA_E2E_TRACING}" in
  off)
    unset PUBLIRA_TRACING_ENABLED PUBLIRA_E2E_JAEGER_BASE_URL
    ;;
  on)
    export PUBLIRA_TRACING_ENABLED=true
    export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:${PUBLIRA_E2E_JAEGER_OTLP_PORT}"
    export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
    export OTEL_TRACES_EXPORTER=otlp
    unset OTEL_SERVICE_NAME OTEL_RESOURCE_ATTRIBUTES OTEL_TRACES_SAMPLER OTEL_TRACES_SAMPLER_ARG
    export PUBLIRA_DEPLOYMENT_ENVIRONMENT=development
    export PUBLIRA_E2E_JAEGER_BASE_URL="http://127.0.0.1:${PUBLIRA_E2E_JAEGER_QUERY_PORT}"
    _e2e_compose_profiles+=(tracing)
    ;;
  *)
    printf '[e2e] ERROR: PUBLIRA_E2E_TRACING %s is neither on nor off\n' \
      "${PUBLIRA_E2E_TRACING}" >&2
    exit 2
    ;;
esac
COMPOSE_PROFILES="$(
  IFS=,
  printf %s "${_e2e_compose_profiles[*]}"
)"
export COMPOSE_PROFILES
unset _e2e_compose_profiles

# The periodic jobs the worker runs, in seconds. Short so a scheduled
# episode, a free window boundary, a tenant's midnight, and the period a
# free-after-publication rule adds all land within the same Playwright run
# instead of after multi-minute waits.
export PUBLIRA_E2E_PUBLISH_EPISODES_INTERVAL_SEC="${PUBLIRA_E2E_PUBLISH_EPISODES_INTERVAL_SEC:-2}"
export PUBLIRA_E2E_FREE_WINDOW_INTERVAL_SEC="${PUBLIRA_E2E_FREE_WINDOW_INTERVAL_SEC:-2}"
export PUBLIRA_E2E_TENANT_DAY_INTERVAL_SEC="${PUBLIRA_E2E_TENANT_DAY_INTERVAL_SEC:-2}"
export PUBLIRA_E2E_FREE_AFTER_INTERVAL_SEC="${PUBLIRA_E2E_FREE_AFTER_INTERVAL_SEC:-2}"

export PNCH_CACHE_APP="${PNCH_CACHE_APP:-web-storefront}"

# Session cookie (JWE) key for the three Next.js apps. Required — the apps have
# no fallback. Test-stack value only; inheriting the devcontainer's is fine
# because nothing here depends on which key it is, only that one is set.
export PUBLIRA_AUTH_SECRET="${PUBLIRA_AUTH_SECRET:-publira-e2e-only-insecure-web-session-secret}"

# Access token (HS256) signing key for publira server. Required — it exits
# at startup without it. Same reasoning as PUBLIRA_AUTH_SECRET above: any value
# works as long as every process in the stack shares it.
export PUBLIRA_AUTH_JWT_SECRET="${PUBLIRA_AUTH_JWT_SECRET:-publira-e2e-only-insecure-access-token-secret}"

# Next.js cache-tag revalidation. Without a token the Go servers build no
# revalidate client at all, so every RevalidateTags call is a no-op and a
# setting saved through a console stays behind a `"use cache"` entry for the
# whole run. The token is the shared secret between those servers and the
# revalidate Route Handler each web app mounts; any value works as long as
# every process in the stack has the same one.
export PUBLIRA_REVALIDATE_TOKEN="${PUBLIRA_REVALIDATE_TOKEN:-publira-e2e-only-insecure-revalidate-token}"
# The credentials the tenant console reads tenant-level data from the admin API
# with, and the Platform Console platform-level data from the platform API,
# each shared by the server and that console alone.
export PUBLIRA_WEB_SERVICE_TOKEN="${PUBLIRA_WEB_SERVICE_TOKEN:-publira-e2e-only-insecure-web-service-token}"
export PUBLIRA_PLATFORM_SERVICE_TOKEN="${PUBLIRA_PLATFORM_SERVICE_TOKEN:-publira-e2e-only-insecure-platform-service-token}"

# Where the servers send the tags. Always built from the E2E ports, for the
# same reason as PUBLIRA_REDIS_URL above: an inherited Dev Container value
# names the dev stack's apps, so the tags would drop another build's cache
# entries and leave this run's untouched. The hostnames follow how start-apps
# binds each app — web-storefront binds `localhost`, while web-admin and
# web-platform bind 0.0.0.0 and are reached over IPv4.
export PUBLIRA_WEB_STOREFRONT_INTERNAL_URL="http://localhost:${PUBLIRA_E2E_WEB_STOREFRONT_PORT}"
export PUBLIRA_WEB_ADMIN_INTERNAL_URL="http://127.0.0.1:${PUBLIRA_E2E_WEB_ADMIN_PORT}"
export PUBLIRA_WEB_PLATFORM_INTERNAL_URL="http://127.0.0.1:${PUBLIRA_E2E_WEB_PLATFORM_PORT}"

# Where the worker renders its mail. Always built from the E2E port, for
# the same reason as PUBLIRA_REDIS_URL above: the isolated dev profile exports
# PUBLIRA_EMAIL_RENDERER_URL for its own renderer, so an inherited value would
# have this stack's worker render through a process it neither starts nor stops.
export PUBLIRA_EMAIL_RENDERER_URL="http://127.0.0.1:${PUBLIRA_E2E_EMAIL_RENDERER_PORT}"

# Where publira server converts the images it delivers. Always this stack's own
# service, which the outage scenario stops.
export PUBLIRA_IMAGE_PROCESSOR_URL="http://127.0.0.1:${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}"

# Where publira server reads the sign-in providers' signing keys: the stand-ins
# emulators/apple-sign-in, emulators/google-sign-in, and
# emulators/microsoft-sign-in serve, each with a key of its own, so a spec can
# sign the ID token a provider would have issued.
export PUBLIRA_SIGN_IN_APPLE_KEYS_URL="http://127.0.0.1:${PUBLIRA_E2E_APPLE_SIGN_IN_PORT}/keys"
export PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL="http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_SIGN_IN_PORT}/keys"
export PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL="http://127.0.0.1:${PUBLIRA_E2E_MICROSOFT_SIGN_IN_PORT}/keys"

# Where publira server and publira worker call Stripe's API: the stand-in
# emulators/stripe serves, so a checkout is paid on its page and reported by
# its webhook rather than sent to Stripe. Always built from the E2E port, never
# inherited.
export PUBLIRA_STRIPE_API_URL="http://127.0.0.1:${PUBLIRA_E2E_STRIPE_PORT}"

# Where publira server and publira worker call Paidy's API: the stand-in
# emulators/paidy serves, so the payment the fake of Paidy Checkout authorized
# is read and captured there rather than at Paidy. Always built from the E2E
# port, never inherited.
export PUBLIRA_PAIDY_API_URL="http://127.0.0.1:${PUBLIRA_E2E_PAIDY_PORT}"

# Where publira server and publira worker call PAY.JP's and PayPay's APIs: the
# stand-ins emulators/payjp and emulators/paypay serve, so a checkout is paid
# on their pages and reported by their notifications. Always built from the E2E
# ports, never inherited.
export PUBLIRA_PAYJP_API_URL="http://127.0.0.1:${PUBLIRA_E2E_PAYJP_PORT}"
export PUBLIRA_PAYPAY_API_URL="http://127.0.0.1:${PUBLIRA_E2E_PAYPAY_PORT}"

# Where publira server and publira worker call the App Store Server API, the
# Google Play Developer API and its token endpoint, and read the key set a
# Google Play notification's token is signed with: the stand-in
# emulators/app-store serves the first, and emulators/google-play the others.
# Always built from the E2E ports, never inherited.
export PUBLIRA_APP_STORE_API_URL="http://127.0.0.1:${PUBLIRA_E2E_APP_STORE_PORT}"
export PUBLIRA_GOOGLE_PLAY_API_URL="http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_PLAY_PORT}"
export PUBLIRA_GOOGLE_PLAY_TOKEN_URL="${PUBLIRA_GOOGLE_PLAY_API_URL}/token"
export PUBLIRA_GOOGLE_PLAY_PUSH_KEYS_URL="${PUBLIRA_GOOGLE_PLAY_API_URL}/certs"

# Where web-storefront forwards a tenant's Google tag gateway path in place of
# `https://<tag ID>.fps.goog`: the stand-in emulators/google-tag-gateway
# serves, so no reader's request reaches Google. Always built from the E2E
# port, never inherited.
export PUBLIRA_GOOGLE_TAG_GATEWAY_URL="http://127.0.0.1:${PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_PORT}"

# Where the platform console auth mail points, and the host operators' passkeys
# are bound to. Without this the worker's links would name the dev stack's port
# instead of this run's, and the server would offer no passkeys.
export PUBLIRA_PLATFORM_APP_URL="${PUBLIRA_E2E_WEB_PLATFORM_BASE_URL}"

# This edge serves plain HTTP.
export PUBLIRA_TENANT_URL_SCHEME=http

# Secret decryption. Every secret the seeds under db/seeds/scenarios/ store is
# sealed with this key, so changing it means sealing each of them again.
# 32 bytes, base64url, as the parser requires. Never inherited, the _FILE form
# included: the seeds open with this key alone, and a process given both forms
# refuses to start.
export PUBLIRA_SECRET_ENCRYPTION_KEYS="e2e:ZTJlLW9ubHktaW5zZWN1cmUtc2VjcmV0LWtleS0zMmI"
export PUBLIRA_SECRET_ENCRYPTION_PRIMARY_KEY_ID=e2e
unset PUBLIRA_SECRET_ENCRYPTION_KEYS_FILE

# The format the server and the worker log in. The `server-logs` teardown reads
# their records as `time=… level=… msg=…`, so an inherited json is overridden.
export PUBLIRA_LOG_FORMAT=text

# PID files, logs, and local storage for one stack run.
#
# Concurrent stacks that override ports or COMPOSE_PROJECT_NAME must not share
# PID/log state: stop-apps would kill the other run. When PUBLIRA_E2E_RUN_DIR is unset
# and any of those knobs leave the defaults, isolate under a subdirectory named
# from the project + port numbers (same overrides → same path). Explicit
# PUBLIRA_E2E_RUN_DIR always wins. The default path e2e/.run is kept for the standard
# single-stack / CI layout so artifacts stay stable.
if [[ -n "${_E2E_RUN_DIR_FROM_ENV}" ]]; then
  export PUBLIRA_E2E_RUN_DIR="${_E2E_RUN_DIR_FROM_ENV}"
else
  _e2e_uses_default_stack=1
  if [[ "${COMPOSE_PROJECT_NAME}" != "publira-e2e" ]] ||
    [[ "${PUBLIRA_E2E_POSTGRES_PORT}" != "5433" ]] ||
    [[ "${PUBLIRA_E2E_REDIS_PORT}" != "6380" ]] ||
    [[ "${PUBLIRA_E2E_RUSTFS_PORT}" != "9003" ]] ||
    [[ "${PUBLIRA_E2E_MAILPIT_SMTP_PORT}" != "1026" ]] ||
    [[ "${PUBLIRA_E2E_MAILPIT_HTTP_PORT}" != "8026" ]] ||
    [[ "${PUBLIRA_E2E_WEB_STOREFRONT_PORT}" != "3000" ]] ||
    [[ "${PUBLIRA_E2E_WEB_ADMIN_PORT}" != "4000" ]] ||
    [[ "${PUBLIRA_E2E_WEB_PLATFORM_PORT}" != "4100" ]] ||
    [[ "${PUBLIRA_E2E_PUBLIC_API_PORT}" != "8000" ]] ||
    [[ "${PUBLIRA_E2E_WORKER_PORT}" != "8003" ]] ||
    [[ "${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}" != "8090" ]] ||
    [[ "${PUBLIRA_E2E_EMAIL_RENDERER_PORT}" != "8300" ]] ||
    [[ "${PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT}" != "8700" ]] ||
    [[ "${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT}" != "8701" ]] ||
    [[ "${_e2e_emulator_ports_are_default}" -eq 0 ]] ||
    [[ "${PUBLIRA_E2E_OPENSEARCH_PORT}" != "9201" ]] ||
    [[ "${PUBLIRA_E2E_JAEGER_OTLP_PORT}" != "4319" ]] ||
    [[ "${PUBLIRA_E2E_JAEGER_QUERY_PORT}" != "16687" ]] ||
    [[ "${PUBLIRA_E2E_BROWSER_PORT}" != "3090" ]] ||
    [[ "${PUBLIRA_E2E_EDGE_PORT}" != "3080" ]]; then
    _e2e_uses_default_stack=0
  fi
  if [[ "${_e2e_uses_default_stack}" -eq 1 ]]; then
    export PUBLIRA_E2E_RUN_DIR="${PUBLIRA_E2E_DIR}/.run"
  else
    # Directory name encodes the override set so start/stop/wait in one session
    # share state, while a different port set gets its own directory. The
    # emulators' ports are a checksum in it, since a file name may have 255
    # bytes and the table of them grows.
    _e2e_emulator_ports_sum="$(cksum <<< "${E2E_EMULATOR_PORTS[*]}")"
    export PUBLIRA_E2E_RUN_DIR="${PUBLIRA_E2E_DIR}/.run/${COMPOSE_PROJECT_NAME}-pg${PUBLIRA_E2E_POSTGRES_PORT}-rd${PUBLIRA_E2E_REDIS_PORT}-s3${PUBLIRA_E2E_RUSTFS_PORT}-mp${PUBLIRA_E2E_MAILPIT_SMTP_PORT}-${PUBLIRA_E2E_MAILPIT_HTTP_PORT}-h${PUBLIRA_E2E_WEB_STOREFRONT_PORT}-a${PUBLIRA_E2E_WEB_ADMIN_PORT}-p${PUBLIRA_E2E_WEB_PLATFORM_PORT}-api${PUBLIRA_E2E_PUBLIC_API_PORT}-w${PUBLIRA_E2E_WORKER_PORT}-ip${PUBLIRA_E2E_IMAGE_PROCESSOR_PORT}-er${PUBLIRA_E2E_EMAIL_RENDERER_PORT}-wr${PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT}-${PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT}-em${_e2e_emulator_ports_sum%% *}-os${PUBLIRA_E2E_OPENSEARCH_PORT}-jg${PUBLIRA_E2E_JAEGER_OTLP_PORT}-${PUBLIRA_E2E_JAEGER_QUERY_PORT}-br${PUBLIRA_E2E_BROWSER_PORT}-edge${PUBLIRA_E2E_EDGE_PORT}"
  fi
  unset _e2e_uses_default_stack
fi
unset _E2E_RUN_DIR_FROM_ENV _e2e_emulator_ports_are_default _e2e_emulator_ports_sum

RUN_DIR="${PUBLIRA_E2E_RUN_DIR}"
LOG_DIR="${RUN_DIR}/logs"

# Where ensure_app_store_chain keeps the certificate chain the App Store
# emulator signs with, whose root publira server and publira worker trust in
# place of Apple's. Kept with the run, since the server reads the root once.
export PUBLIRA_E2E_APP_STORE_DIR="${RUN_DIR}/app-store"
export PUBLIRA_APP_STORE_ROOT_CERT_FILE="${PUBLIRA_E2E_APP_STORE_DIR}/root.pem"
# Where the emulators that make a signing key when they first start keep it, in
# a directory each, which compose.yaml mounts into that emulator alone.
export PUBLIRA_E2E_EMULATOR_KEYS_DIR="${RUN_DIR}/emulator-keys"
# The user the emulators run as: the one whose run directory the keys and the
# App Store chain are kept in, since each file is readable by its owner alone.
PUBLIRA_E2E_EMULATOR_USER="$(id -u):$(id -g)"
export PUBLIRA_E2E_EMULATOR_USER
# The certificate ensure_webhook_receiver_cert makes.
export PUBLIRA_E2E_WEBHOOK_RECEIVER_CERT_FILE="${RUN_DIR}/webhook-receiver-cert.pem"
export PUBLIRA_E2E_WEBHOOK_RECEIVER_KEY_FILE="${RUN_DIR}/webhook-receiver-key.pem"
PID_DIR="${RUN_DIR}/pids"
# Traefik reads its routers from a watched directory. The backend ports are
# overridable and the request-rate allowances raised, so the two files are
# written per run rather than committed, and compose mounts them through this
# variable.
export PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR="${RUN_DIR}/traefik"

# Lease for the compose project. Docker resources are keyed by
# COMPOSE_PROJECT_NAME, so a second stack with the same project would
# compose-down the first. A background holder keeps the lease after up.sh
# exits; only the owning PUBLIRA_E2E_RUN_DIR may release it (down.sh).
PUBLIRA_E2E_LOCK_FILE="${PUBLIRA_E2E_DIR}/.run/locks/${COMPOSE_PROJECT_NAME}.lock"
PUBLIRA_E2E_LEASE_FILE="${PUBLIRA_E2E_DIR}/.run/locks/${COMPOSE_PROJECT_NAME}.lease"

e2e_log() {
  printf '[e2e] %s\n' "$*"
}

e2e_err() {
  printf '[e2e] ERROR: %s\n' "$*" >&2
}

compose() {
  docker compose -f "${COMPOSE_FILE}" -p "${COMPOSE_PROJECT_NAME}" "$@"
}

ensure_run_dirs() {
  mkdir -p "${LOG_DIR}" "${PID_DIR}" "${PUBLIRA_E2E_TRAEFIK_DYNAMIC_DIR}"
  # Made here because Docker makes the directory of a mount that is missing as
  # root, where the emulator could not write its key.
  mkdir -p "${E2E_EMULATOR_NAMES[@]/#/${PUBLIRA_E2E_EMULATOR_KEYS_DIR}/}"
}

is_pid_running() {
  local pid="$1"
  [[ -n "${pid}" ]] && kill -0 "${pid}" 2> /dev/null
}

# Process start time as a fingerprint to detect PID reuse (see stop_pid_file).
pid_start_time() {
  local pid="$1"
  ps -o lstart= -p "${pid}" 2> /dev/null | xargs || true
}

e2e_lease_run_dir() {
  sed -n '1p' "${PUBLIRA_E2E_LEASE_FILE}" 2> /dev/null || true
}

e2e_lease_holder_alive() {
  local pid recorded_start
  [[ -f "${PUBLIRA_E2E_LEASE_FILE}" ]] || return 1
  pid="$(sed -n '2p' "${PUBLIRA_E2E_LEASE_FILE}" 2> /dev/null || true)"
  recorded_start="$(sed -n '3p' "${PUBLIRA_E2E_LEASE_FILE}" 2> /dev/null || true)"
  is_pid_running "${pid}" || return 1
  [[ -n "${recorded_start}" && "$(pid_start_time "${pid}")" == "${recorded_start}" ]]
}

e2e_refuse_foreign_lease() {
  e2e_err "compose project ${COMPOSE_PROJECT_NAME} is already in use (owned by $(e2e_lease_run_dir)); wait or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT"
  exit 1
}

# Ownership that outlives the lease holder.
#
# The lease names its owner only while its holder process is alive, and a stack
# outlives that process easily: kill the holder, or lose it with the terminal it
# was started from, and the containers stay up with Postgres still answering on
# PUBLIRA_E2E_POSTGRES_PORT. A run that finds no lease therefore asks the stack itself
# whose it is — compose.yaml stamps PUBLIRA_E2E_RUN_DIR on every container it creates,
# and a label lives exactly as long as the container carrying it.
PUBLIRA_E2E_STACK_OWNER=""
PUBLIRA_E2E_STACK_PORT=""
PUBLIRA_E2E_STACK_PORT_PROJECT=""

# Sets PUBLIRA_E2E_STACK_OWNER to the run directory of another run's stack under this
# compose project and returns 0. The owner is empty when the containers carry no
# label at all, which is a stack these scripts did not create. A labelled
# container is named in preference to an unlabelled one: teardown may remove the
# unlabelled kind, and must not miss another run's container beside them.
# Returns 1 when the project has no containers, or every one of them is this
# run's.
e2e_find_foreign_stack() {
  local run_dir found=1
  PUBLIRA_E2E_STACK_OWNER=""
  if ! command -v docker > /dev/null 2>&1; then
    return 1
  fi
  while read -r run_dir; do
    if [[ "${run_dir}" == "${PUBLIRA_E2E_RUN_DIR}" ]]; then
      continue
    fi
    found=0
    if [[ -n "${run_dir}" ]]; then
      PUBLIRA_E2E_STACK_OWNER="${run_dir}"
      break
    fi
  done < <(docker ps --all \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME}" \
    --format '{{.Label "dev.publira.e2e.run-dir"}}' 2> /dev/null | sort -u)
  return "${found}"
}

# Teardown removes the project's containers and volumes, so it asks the
# containers whose they are as acquire does: a lease holder that is gone leaves
# the stack, and the run using it, in place. Containers with no label stay
# removable, because teardown is how require_no_foreign_stack tells the reader
# to clear them.
require_no_foreign_owned_stack() {
  if e2e_find_foreign_stack && [[ -n "${PUBLIRA_E2E_STACK_OWNER}" ]]; then
    e2e_err "compose project ${COMPOSE_PROJECT_NAME} is in use by the stack of ${PUBLIRA_E2E_STACK_OWNER}; tear it down from there, or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT to this run's"
    exit 1
  fi
}

# Sets PUBLIRA_E2E_STACK_PORT and PUBLIRA_E2E_STACK_PORT_PROJECT to a data port of this run that
# another compose project already publishes, and returns 0. Such a stack touches
# neither this project's lease nor its containers, yet `pnpm setup:e2e:db` would still
# migrate and re-seed the Postgres behind PUBLIRA_E2E_POSTGRES_PORT. Only the
# services that publish a port are covered. Docker lists no port for the edge,
# the browser, and the emulators, which use the host's network, nor for the
# apps, which are host processes: up.sh and start-apps.sh check those against
# the listening sockets.
e2e_find_foreign_port_publisher() {
  local port project
  local -a ports
  PUBLIRA_E2E_STACK_PORT=""
  PUBLIRA_E2E_STACK_PORT_PROJECT=""
  if ! command -v docker > /dev/null 2>&1; then
    return 1
  fi
  ports=(
    "${PUBLIRA_E2E_POSTGRES_PORT}"
    "${PUBLIRA_E2E_REDIS_PORT}"
    "${PUBLIRA_E2E_RUSTFS_PORT}"
    "${PUBLIRA_E2E_MAILPIT_SMTP_PORT}"
    "${PUBLIRA_E2E_MAILPIT_HTTP_PORT}"
  )
  # The engine's and the collector's ports are this run's only when the run
  # starts them.
  if [[ "${PUBLIRA_E2E_SEARCH_BACKEND}" == "opensearch" ]]; then
    ports+=("${PUBLIRA_E2E_OPENSEARCH_PORT}")
  fi
  if [[ "${PUBLIRA_E2E_TRACING}" == "on" ]]; then
    ports+=("${PUBLIRA_E2E_JAEGER_OTLP_PORT}" "${PUBLIRA_E2E_JAEGER_QUERY_PORT}")
  fi
  for port in "${ports[@]}"; do
    while read -r project; do
      if [[ -z "${project}" || "${project}" == "${COMPOSE_PROJECT_NAME}" ]]; then
        continue
      fi
      PUBLIRA_E2E_STACK_PORT="${port}"
      PUBLIRA_E2E_STACK_PORT_PROJECT="${project}"
      return 0
    done < <(docker ps \
      --filter "publish=${port}" \
      --format '{{.Label "com.docker.compose.project"}}' 2> /dev/null | sort -u)
  done
  return 1
}

# Refuse before anything writes: up.sh would find the other run's containers
# healthy and report success, and db-setup.sh would migrate and re-seed its
# database.
require_no_foreign_stack() {
  if e2e_find_foreign_stack; then
    if [[ -n "${PUBLIRA_E2E_STACK_OWNER}" ]]; then
      e2e_err "compose project ${COMPOSE_PROJECT_NAME} is already in use (stack owned by ${PUBLIRA_E2E_STACK_OWNER}); wait or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT"
    else
      e2e_err "compose project ${COMPOSE_PROJECT_NAME} is already in use (containers these scripts did not create); remove them with 'pnpm down:e2e', or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT"
    fi
    exit 1
  fi
  if e2e_find_foreign_port_publisher; then
    e2e_err "port ${PUBLIRA_E2E_STACK_PORT} is published by compose project ${PUBLIRA_E2E_STACK_PORT_PROJECT}; wait or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT"
    exit 1
  fi
}

e2e_port_is_listening() {
  local port="$1"
  ss -ltn 2> /dev/null | grep -E ":${port}\\b" > /dev/null ||
    netstat -ltn 2> /dev/null | grep -E ":${port}\\b" > /dev/null
}

# True while this compose project's container for the service runs on the port,
# which compose.yaml labels it with.
e2e_host_service_is_running() {
  local service="$1" port="$2"
  docker ps --quiet \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME}" \
    --filter "label=com.docker.compose.service=${service}" \
    --filter "label=dev.publira.e2e.host-port=${port}" 2> /dev/null | grep . > /dev/null
}

# Refuse to start a service that uses the host's network on a port something
# else listens on. A healthcheck asks the port, so another stack's browser or
# emulator would pass it and answer this run. Takes the services up.sh was
# given, none meaning every one of them.
require_free_host_service_ports() {
  local row service variable port
  for row in \
    "traefik PUBLIRA_E2E_EDGE_PORT" \
    "browser PUBLIRA_E2E_BROWSER_PORT" \
    "${E2E_EMULATORS[@]%=*}"; do
    read -r service variable <<< "${row}"
    if [[ $# -gt 0 && " $* " != *" ${service} "* ]]; then
      continue
    fi
    port="${!variable}"
    if e2e_port_is_listening "${port}" && ! e2e_host_service_is_running "${service}" "${port}"; then
      e2e_err "port ${port}, which the ${service} service listens on, is already in use; free it or override ${variable}"
      exit 1
    fi
  done
}

# True while nothing holds the compose-project lock.
e2e_lock_is_free() {
  if ! command -v flock > /dev/null 2>&1; then
    return 0
  fi
  if [[ ! -e "${PUBLIRA_E2E_LOCK_FILE}" ]]; then
    return 0
  fi
  flock -n "${PUBLIRA_E2E_LOCK_FILE}" true 2> /dev/null
}

# PUBLIRA_E2E_LOCK_FILE keeps whatever path the caller reached the repository through,
# symlinks included, while /proc reports the physical one. Resolve the directory
# with `pwd -P` so the two can be compared (`readlink -f` is GNU-only).
e2e_lock_file_physical() {
  local dir
  dir="$(cd "$(dirname "${PUBLIRA_E2E_LOCK_FILE}")" 2> /dev/null && pwd -P)" || return 1
  printf '%s/%s\n' "${dir}" "$(basename "${PUBLIRA_E2E_LOCK_FILE}")"
}

# PIDs with the lock file open, newline separated. The lease file normally
# records the holder; this is the fallback for when it is gone and the pid has
# to be recovered from the kernel instead. Linux only — elsewhere the caller
# falls back to printing a recovery hint.
e2e_lock_holder_pids() {
  local fd pid target physical
  if [[ ! -d /proc || ! -e "${PUBLIRA_E2E_LOCK_FILE}" ]]; then
    return 0
  fi
  physical="$(e2e_lock_file_physical || true)"
  physical="${physical:-${PUBLIRA_E2E_LOCK_FILE}}"
  for fd in /proc/[0-9]*/fd/*; do
    target="$(readlink "${fd}" 2> /dev/null || true)"
    if [[ "${target}" != "${PUBLIRA_E2E_LOCK_FILE}" && "${target}" != "${physical}" ]]; then
      continue
    fi
    pid="${fd#/proc/}"
    pid="${pid%%/*}"
    if [[ "${pid}" == "$$" || "${pid}" == "${BASHPID}" ]]; then
      continue
    fi
    printf '%s\n' "${pid}"
  done | sort -un
}

e2e_lock_holder_hint() {
  printf "identify it with 'fuser %s' or 'lsof %s', then kill it" "${PUBLIRA_E2E_LOCK_FILE}" "${PUBLIRA_E2E_LOCK_FILE}"
}

# SIGTERM, then SIGKILL. Best effort: callers verify by the lock, not the pid,
# because a reaped-late zombie still answers `kill -0`.
e2e_terminate_pid() {
  local pid="$1" _
  if [[ -z "${pid}" ]]; then
    return 0
  fi
  kill "${pid}" 2> /dev/null || true
  for _ in $(seq 1 30); do
    if ! is_pid_running "${pid}"; then
      return 0
    fi
    sleep 0.1
  done
  kill -9 "${pid}" 2> /dev/null || true
}

# Teardown removes the lease file, so a holder that outlives it can never be
# named again and every later acquire fails with no way back. Find it
# through /proc and take the lock back.
e2e_reclaim_orphan_lock() {
  local pid pids _
  # A just-killed holder releases the descriptor asynchronously, so give the
  # lock a moment before concluding someone else still owns it. Without the
  # wait, a platform with no /proc to search would fail teardown outright.
  for _ in $(seq 1 30); do
    if e2e_lock_is_free; then
      return 0
    fi
    sleep 0.1
  done
  pids="$(e2e_lock_holder_pids)"
  if [[ -z "${pids}" ]]; then
    e2e_err "compose project ${COMPOSE_PROJECT_NAME} lock ${PUBLIRA_E2E_LOCK_FILE} is held by an unidentified process; $(e2e_lock_holder_hint)"
    return 1
  fi
  while read -r pid; do
    if [[ -z "${pid}" ]]; then
      continue
    fi
    e2e_log "reclaiming ${COMPOSE_PROJECT_NAME} lock from orphaned holder (pid ${pid})"
    e2e_terminate_pid "${pid}"
  done <<< "${pids}"
  for _ in $(seq 1 30); do
    if e2e_lock_is_free; then
      return 0
    fi
    sleep 0.1
  done
  e2e_err "compose project ${COMPOSE_PROJECT_NAME} lock ${PUBLIRA_E2E_LOCK_FILE} is still held after killing $(tr '\n' ' ' <<< "${pids}" | sed 's/ $//'); $(e2e_lock_holder_hint)"
  return 1
}

# The lock is taken but no lease names the owner: without the pid the reader
# cannot act, so print it.
e2e_report_lock_holders() {
  local pids
  pids="$(e2e_lock_holder_pids)"
  if [[ -z "${pids}" ]]; then
    e2e_err "lock ${PUBLIRA_E2E_LOCK_FILE} is held but no lease file names the owner; $(e2e_lock_holder_hint)"
    return 0
  fi
  e2e_err "lock ${PUBLIRA_E2E_LOCK_FILE} is held by pid(s) $(tr '\n' ' ' <<< "${pids}" | sed 's/ $//') with no lease file; run 'pnpm down:e2e' to reclaim it"
}

# Detached holder so the lease outlives up.sh / start-apps.sh. Leftover-stack
# commands with the same PUBLIRA_E2E_RUN_DIR join; a different RUN_DIR is refused.
e2e_spawn_lease_holder() {
  mkdir -p "$(dirname "${PUBLIRA_E2E_LOCK_FILE}")"
  local ready pid waited
  ready="$(mktemp)"
  # Detached from the caller's stdio: the holder outlives up.sh, and keeping the
  # inherited pipe open blocks whoever reads its output until teardown.
  (
    if command -v flock > /dev/null 2>&1; then
      exec 9> "${PUBLIRA_E2E_LOCK_FILE}"
      flock -n 9 || exit 1
    fi
    printf '%s\n' "${BASHPID}" > "${ready}"
    # exec so the recorded pid *is* the process holding fd 9. A `sleep` child
    # would inherit the descriptor and keep the flock alive after the holder is
    # killed, stranding the project with no lease file to recover from.
    # The delay is ~68 years; `sleep infinity` is GNU-only.
    exec sleep 2147483647
  ) < /dev/null > /dev/null 2>&1 &
  waited=0
  while [[ ! -s "${ready}" ]]; do
    if ! kill -0 $! 2> /dev/null && [[ ! -s "${ready}" ]]; then
      rm -f "${ready}"
      e2e_err "compose project ${COMPOSE_PROJECT_NAME} is already in use; wait or set COMPOSE_PROJECT_NAME and PUBLIRA_E2E_*_PORT"
      e2e_report_lock_holders
      exit 1
    fi
    if ((waited > 50)); then
      rm -f "${ready}"
      e2e_err "compose project ${COMPOSE_PROJECT_NAME} lock holder did not start"
      exit 1
    fi
    sleep 0.1
    waited=$((waited + 1))
  done
  pid="$(cat "${ready}")"
  rm -f "${ready}"
  printf '%s\n%s\n%s\n' "${PUBLIRA_E2E_RUN_DIR}" "${pid}" "$(pid_start_time "${pid}")" > "${PUBLIRA_E2E_LEASE_FILE}"
}

# Spawn a holder or join the existing owner. Children inherit PUBLIRA_E2E_LOCK_HELD=1
# and skip so `bash up.sh` from run.sh does not spawn a second holder.
acquire_e2e_lock() {
  if [[ "${PUBLIRA_E2E_LOCK_HELD:-0}" == "1" ]]; then
    return 0
  fi
  if e2e_lease_holder_alive; then
    if [[ "$(e2e_lease_run_dir)" == "${PUBLIRA_E2E_RUN_DIR}" ]]; then
      export PUBLIRA_E2E_LOCK_HELD=1
      return 0
    fi
    e2e_refuse_foreign_lease
  fi
  # No live lease holder says nothing about whether a stack is up, so ask the
  # containers before taking the project over for this run.
  require_no_foreign_stack
  rm -f "${PUBLIRA_E2E_LEASE_FILE}"
  e2e_spawn_lease_holder
  export PUBLIRA_E2E_LOCK_HELD=1
}

# stop-apps must not create a lease; it only refuses a foreign owner. It removes
# the server container, which is named after the compose project, so a foreign
# stack is refused even with no lease holder.
join_e2e_lease() {
  if [[ "${PUBLIRA_E2E_LOCK_HELD:-0}" == "1" ]]; then
    return 0
  fi
  if e2e_lease_holder_alive; then
    if [[ "$(e2e_lease_run_dir)" == "${PUBLIRA_E2E_RUN_DIR}" ]]; then
      export PUBLIRA_E2E_LOCK_HELD=1
      return 0
    fi
    e2e_refuse_foreign_lease
  fi
  require_no_foreign_owned_stack
}

require_e2e_owner_or_free() {
  if e2e_lease_holder_alive && [[ "$(e2e_lease_run_dir)" != "${PUBLIRA_E2E_RUN_DIR}" ]]; then
    e2e_refuse_foreign_lease
  fi
  require_no_foreign_owned_stack
}

# Owner-only. A leftover `pnpm down:e2e` matches the lease RUN_DIR and succeeds;
# a second stack with another PUBLIRA_E2E_RUN_DIR cannot tear the first down.
release_e2e_lease() {
  local pid
  if e2e_lease_holder_alive; then
    if [[ "$(e2e_lease_run_dir)" != "${PUBLIRA_E2E_RUN_DIR}" ]]; then
      e2e_refuse_foreign_lease
    fi
    pid="$(sed -n '2p' "${PUBLIRA_E2E_LEASE_FILE}" 2> /dev/null || true)"
    e2e_terminate_pid "${pid}"
  fi
  rm -f "${PUBLIRA_E2E_LEASE_FILE}"
  # Nothing owns the lock now, so anything still holding it is an orphan from a
  # crashed or hard-killed run: teardown is the place that can free it.
  e2e_reclaim_orphan_lock
}

read_pid() {
  local name="$1"
  local file="${PID_DIR}/${name}.pid"
  if [[ -f "${file}" ]]; then
    sed -n '1p' "${file}"
  fi
}

write_pid() {
  local name="$1"
  local pid="$2"
  printf '%s\n%s\n' "${pid}" "$(pid_start_time "${pid}")" > "${PID_DIR}/${name}.pid"
}

# A pid is not reused while a group still carries it, so only a live leader
# started at another time means the number now belongs to someone else.
pid_is_reused() {
  local pid="$1" recorded_start="$2"
  is_pid_running "${pid}" && [[ -z "${recorded_start}" || "$(pid_start_time "${pid}")" != "${recorded_start}" ]]
}

# Whether the process group the pid file of the name records still runs, which
# a process that was started a moment ago does before its readiness URL answers.
recorded_process_is_running() {
  local name="$1" pid recorded_start
  pid="$(read_pid "${name}")"
  [[ "${pid}" =~ ^[0-9]+$ ]] || return 1
  recorded_start="$(sed -n '2p' "${PID_DIR}/${name}.pid" 2> /dev/null || true)"
  process_group_is_running "${pid}" && ! pid_is_reused "${pid}" "${recorded_start}"
}

# Job control gives the job a process group whose id is the recorded pid, so
# stop_pid_file also reaches what it forks: `next dev` binds from a child.
#
# A recorded process that still runs is left alone: a second one would fail to
# bind the port and still take the pid file, and no stop would reach the first.
start_process_group() {
  local name="$1" dir="$2" log="$3" pid
  shift 3
  if recorded_process_is_running "${name}"; then
    e2e_log "${name} already started (process group $(read_pid "${name}"))"
    return 0
  fi
  set -m
  (cd "${dir}" && exec "$@") >> "${log}" 2>&1 < /dev/null &
  pid=$!
  set +m
  # The pid file is the only handle teardown uses, so the job is dropped from
  # this shell rather than reported back over whatever it prints next.
  disown "%%"
  write_pid "${name}" "${pid}"
}

# A zombie still answers `kill -0`, and one nobody reaps would keep a finished
# group alive forever, so only a member that is not a zombie counts.
process_group_is_running() {
  ps -A -o pgid=,stat= 2> /dev/null | awk -v pgid="$1" '$1 == pgid && $2 !~ /^Z/ { found = 1 } END { exit !found }'
}

wait_for_process_group_exit() {
  local pgid="$1" _
  for _ in $(seq 1 30); do
    process_group_is_running "${pgid}" || return 0
    sleep 0.2
  done
  ! process_group_is_running "${pgid}"
}

# The pid file is removed only once its group is gone, so a repeated teardown
# can finish an incomplete one.
stop_pid_file() {
  local name="$1"
  local file="${PID_DIR}/${name}.pid"
  if [[ ! -f "${file}" ]]; then
    return 0
  fi
  local pid recorded_start
  pid="$(sed -n '1p' "${file}" 2> /dev/null || true)"
  recorded_start="$(sed -n '2p' "${file}" 2> /dev/null || true)"
  if [[ ! "${pid}" =~ ^[0-9]+$ ]] || ! process_group_is_running "${pid}"; then
    rm -f "${file}"
    return 0
  fi
  if pid_is_reused "${pid}" "${recorded_start}"; then
    e2e_log "skipping ${name}: pid ${pid} start time does not match (likely reused)"
    rm -f "${file}"
    return 0
  fi
  e2e_log "stopping ${name} (process group ${pid})"
  kill -s TERM -- "-${pid}" 2> /dev/null || true
  if ! wait_for_process_group_exit "${pid}"; then
    e2e_log "force-killing ${name} (process group ${pid})"
    kill -s KILL -- "-${pid}" 2> /dev/null || true
    if ! wait_for_process_group_exit "${pid}"; then
      e2e_err "${name} still has processes in group ${pid}; run: pnpm down:e2e"
      return 1
    fi
  fi
  rm -f "${file}"
}

# The chain the App Store emulator signs with, of the shape Apple's is: a root,
# an intermediate carrying the marker extension of Apple's Worldwide Developer
# Relations CA - G6, and a leaf carrying the receipt signer's. publira server
# and publira worker read the root when they start, so the files are written
# once for the run directory and kept: up.sh writes them before it starts the
# emulator, and a stack brought up without one, as the mobile app's is, still
# has a root to read.
ensure_app_store_chain() {
  local dir="${PUBLIRA_E2E_APP_STORE_DIR}"
  if [[ -s "${dir}/root.pem" && -s "${dir}/leaf.pem" ]]; then
    return 0
  fi

  mkdir -p "${dir}"
  local work
  work="$(mktemp -d)"
  local ec=(genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256)

  openssl "${ec[@]}" -out "${work}/root-key.pem" 2> /dev/null
  openssl req -x509 -new -key "${work}/root-key.pem" -days 3650 \
    -subj "/CN=Publira E2E App Store Root CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "${dir}/root.pem" 2> /dev/null

  openssl "${ec[@]}" -out "${work}/intermediate-key.pem" 2> /dev/null
  openssl req -new -key "${work}/intermediate-key.pem" \
    -subj "/CN=Publira E2E App Store Intermediate CA" \
    -out "${work}/intermediate.csr" 2> /dev/null
  printf '%s\n' \
    "basicConstraints=critical,CA:TRUE" \
    "keyUsage=critical,keyCertSign,cRLSign" \
    "1.2.840.113635.100.6.2.1=DER:05:00" > "${work}/intermediate.ext"
  openssl x509 -req -in "${work}/intermediate.csr" -days 3650 \
    -CA "${dir}/root.pem" -CAkey "${work}/root-key.pem" -set_serial 2 \
    -extfile "${work}/intermediate.ext" \
    -out "${dir}/intermediate.pem" 2> /dev/null

  openssl "${ec[@]}" -out "${dir}/leaf-key.pem" 2> /dev/null
  openssl req -new -key "${dir}/leaf-key.pem" \
    -subj "/CN=Publira E2E App Store Receipt Signer" \
    -out "${work}/leaf.csr" 2> /dev/null
  printf '%s\n' \
    "keyUsage=critical,digitalSignature" \
    "1.2.840.113635.100.6.11.1=DER:05:00" > "${work}/leaf.ext"
  openssl x509 -req -in "${work}/leaf.csr" -days 3650 \
    -CA "${dir}/intermediate.pem" -CAkey "${work}/intermediate-key.pem" \
    -set_serial 3 -extfile "${work}/leaf.ext" \
    -out "${dir}/leaf.pem" 2> /dev/null

  rm -rf "${work}"
}

# The self-signed certificate the webhook-receiver stand-in serves https with.
# publira worker reads it as its trust store when it first dials, so it is
# kept for as long as it is valid: a restarted stand-in serves the certificate
# the running worker trusts.
ensure_webhook_receiver_cert() {
  local cert="${PUBLIRA_E2E_WEBHOOK_RECEIVER_CERT_FILE}"
  local key="${PUBLIRA_E2E_WEBHOOK_RECEIVER_KEY_FILE}"
  if [[ -s "${key}" ]] && openssl x509 -checkend 86400 -noout -in "${cert}" > /dev/null 2>&1; then
    return 0
  fi
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout "${key}" -out "${cert}" -days 3650 \
    -subj "/CN=publira-e2e-webhook-receiver" \
    -addext "subjectAltName=IP:127.0.0.1" 2> /dev/null
}

# Keep the log of every emulator this stack has run beside the apps' logs, where
# a failed run is read from.
save_emulator_logs() {
  local service
  while read -r service; do
    if [[ " ${E2E_EMULATOR_NAMES[*]} " == *" ${service} "* ]]; then
      compose logs --no-color --no-log-prefix "${service}" > "${LOG_DIR}/${service}.log" 2>&1 || true
    fi
  done < <(compose ps --all --services 2> /dev/null)
}

readonly E2E_RETRY_ATTEMPTS=3

# Runs the command after $1 until it succeeds, at most E2E_RETRY_ATTEMPTS
# times, backing off between attempts; $1 says what it does, for the messages.
e2e_retry() {
  local what="$1" attempt
  shift
  for ((attempt = 1; ; attempt++)); do
    "$@" && return 0
    if ((attempt == E2E_RETRY_ATTEMPTS)); then
      e2e_err "failed to ${what} after ${E2E_RETRY_ATTEMPTS} attempts"
      exit 1
    fi
    e2e_log "failed to ${what} (attempt ${attempt} of ${E2E_RETRY_ATTEMPTS}); trying again in $((attempt * 5))s"
    sleep $((attempt * 5))
  done
}
