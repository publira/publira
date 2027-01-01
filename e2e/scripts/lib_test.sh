#!/usr/bin/env bash
# Fast checks for PUBLIRA_E2E_RUN_DIR isolation, the table of the emulators,
# the processes the scripts start, the compose-project lock, and the images
# up.sh pulls and builds.
# No Docker, no compiled binaries. Invoked from run.sh so a regression cannot
# ship as "two stacks share server.pid" again.
set -euo pipefail

PUBLIRA_E2E_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="${PUBLIRA_E2E_SCRIPTS_DIR}/lib.sh"
PUBLIRA_E2E_DIR="$(cd "${PUBLIRA_E2E_SCRIPTS_DIR}/.." && pwd)"

failures=0
fail() {
  printf '[e2e] lib_test FAIL: %s\n' "$*" >&2
  failures=$((failures + 1))
}

pass() {
  printf '[e2e] lib_test ok: %s\n' "$*"
}

# The rows of E2E_EMULATORS, `<name> <port variable>=<default port>`.
emulator_rows="$(bash -c 'source "$1"; printf "%s\n" "${E2E_EMULATORS[@]}"' bash "${LIB}")"
unset_emulator_ports=()
while read -r _ port; do
  unset_emulator_ports+=(-u "${port%%=*}")
done <<< "${emulator_rows}"

# Drop inherited stack knobs so each child sees a clean default, then apply
# only the overrides passed as NAME=value arguments.
stack_env() {
  env \
    -u PUBLIRA_E2E_RUN_DIR \
    -u COMPOSE_PROJECT_NAME \
    -u PUBLIRA_E2E_POSTGRES_PORT \
    -u PUBLIRA_E2E_REDIS_PORT \
    -u PUBLIRA_E2E_RUSTFS_PORT \
    -u PUBLIRA_E2E_MAILPIT_SMTP_PORT \
    -u PUBLIRA_E2E_MAILPIT_HTTP_PORT \
    -u PUBLIRA_E2E_MAILPIT_BASE_URL \
    -u PUBLIRA_S3_ENDPOINT \
    -u PUBLIRA_E2E_WEB_STOREFRONT_PORT \
    -u PUBLIRA_E2E_WEB_ADMIN_PORT \
    -u PUBLIRA_E2E_WEB_PLATFORM_PORT \
    -u PUBLIRA_E2E_PUBLIC_API_PORT \
    -u PUBLIRA_E2E_WORKER_PORT \
    -u PUBLIRA_E2E_IMAGE_PROCESSOR_PORT \
    -u PUBLIRA_E2E_EMAIL_RENDERER_PORT \
    -u PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT \
    -u PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT \
    "${unset_emulator_ports[@]}" \
    -u PUBLIRA_E2E_EDGE_PORT \
    -u PUBLIRA_E2E_BROWSER_PORT \
    -u PUBLIRA_E2E_BROWSER_WS_ENDPOINT \
    -u PUBLIRA_E2E_OPENSEARCH_PORT \
    -u PUBLIRA_E2E_SEARCH_BACKEND \
    -u PUBLIRA_E2E_OPENSEARCH_URL \
    -u PUBLIRA_E2E_JAEGER_OTLP_PORT \
    -u PUBLIRA_E2E_JAEGER_QUERY_PORT \
    -u PUBLIRA_E2E_JAEGER_BASE_URL \
    -u PUBLIRA_E2E_TRACING \
    -u COMPOSE_PROFILES \
    -u PUBLIRA_E2E_PREBUILT_EMULATORS \
    -u PUBLIRA_E2E_LOCK_HELD \
    "$@"
}

compute_run_dir() {
  stack_env "$@" bash -c 'source "$1"; printf %s "$PUBLIRA_E2E_RUN_DIR"' bash "${LIB}"
}

default_run_dir="$(compute_run_dir)"
if [[ "${default_run_dir}" == "${PUBLIRA_E2E_DIR}/.run" ]]; then
  pass "default stack keeps e2e/.run"
else
  fail "default PUBLIRA_E2E_RUN_DIR is ${default_run_dir}, want ${PUBLIRA_E2E_DIR}/.run"
fi

host_override_dir="$(compute_run_dir PUBLIRA_E2E_WEB_STOREFRONT_PORT=3001)"
if [[ "${host_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_WEB_STOREFRONT_PORT override still uses ${host_override_dir}"
elif [[ "${host_override_dir}" != *"-h3001-"* ]]; then
  fail "PUBLIRA_E2E_WEB_STOREFRONT_PORT override dir ${host_override_dir} does not encode h3001"
else
  pass "PUBLIRA_E2E_WEB_STOREFRONT_PORT override isolates RUN_DIR"
fi

api_override_dir="$(compute_run_dir PUBLIRA_E2E_PUBLIC_API_PORT=8010)"
if [[ "${api_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_PUBLIC_API_PORT override still uses ${api_override_dir}"
else
  pass "PUBLIRA_E2E_PUBLIC_API_PORT override isolates RUN_DIR"
fi

worker_override_dir="$(compute_run_dir PUBLIRA_E2E_WORKER_PORT=8013)"
if [[ "${worker_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_WORKER_PORT override still uses ${worker_override_dir}"
elif [[ "${worker_override_dir}" != *"-w8013-"* ]]; then
  fail "PUBLIRA_E2E_WORKER_PORT override dir ${worker_override_dir} does not encode w8013"
else
  pass "PUBLIRA_E2E_WORKER_PORT override isolates RUN_DIR"
fi

edge_override_dir="$(compute_run_dir PUBLIRA_E2E_EDGE_PORT=3081)"
if [[ "${edge_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_EDGE_PORT override still uses ${edge_override_dir}"
elif [[ "${edge_override_dir}" != *"-edge3081" ]]; then
  fail "PUBLIRA_E2E_EDGE_PORT override dir ${edge_override_dir} does not encode edge3081"
else
  pass "PUBLIRA_E2E_EDGE_PORT override isolates RUN_DIR"
fi

browser_override_dir="$(compute_run_dir PUBLIRA_E2E_BROWSER_PORT=3091)"
if [[ "${browser_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_BROWSER_PORT override still uses ${browser_override_dir}"
elif [[ "${browser_override_dir}" != *"-br3091-"* ]]; then
  fail "PUBLIRA_E2E_BROWSER_PORT override dir ${browser_override_dir} does not encode br3091"
else
  pass "PUBLIRA_E2E_BROWSER_PORT override isolates RUN_DIR"
fi

mailpit_override_dir="$(compute_run_dir PUBLIRA_E2E_MAILPIT_SMTP_PORT=1027)"
if [[ "${mailpit_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_MAILPIT_SMTP_PORT override still uses ${mailpit_override_dir}"
elif [[ "${mailpit_override_dir}" != *"-mp1027-"* ]]; then
  fail "PUBLIRA_E2E_MAILPIT_SMTP_PORT override dir ${mailpit_override_dir} does not encode mp1027"
else
  pass "PUBLIRA_E2E_MAILPIT_SMTP_PORT override isolates RUN_DIR"
fi

renderer_override_dir="$(compute_run_dir PUBLIRA_E2E_EMAIL_RENDERER_PORT=8310)"
if [[ "${renderer_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_EMAIL_RENDERER_PORT override still uses ${renderer_override_dir}"
elif [[ "${renderer_override_dir}" != *"-er8310-"* ]]; then
  fail "PUBLIRA_E2E_EMAIL_RENDERER_PORT override dir ${renderer_override_dir} does not encode er8310"
else
  pass "PUBLIRA_E2E_EMAIL_RENDERER_PORT override isolates RUN_DIR"
fi

image_processor_override_dir="$(compute_run_dir PUBLIRA_E2E_IMAGE_PROCESSOR_PORT=8091)"
if [[ "${image_processor_override_dir}" == "${PUBLIRA_E2E_DIR}/.run" ]]; then
  fail "PUBLIRA_E2E_IMAGE_PROCESSOR_PORT override still uses ${image_processor_override_dir}"
elif [[ "${image_processor_override_dir}" != *"-ip8091-"* ]]; then
  fail "PUBLIRA_E2E_IMAGE_PROCESSOR_PORT override dir ${image_processor_override_dir} does not encode ip8091"
else
  pass "PUBLIRA_E2E_IMAGE_PROCESSOR_PORT override isolates RUN_DIR"
fi

while read -r port; do
  variable="${port%%=*}"
  override=$((${port#*=} + 1000))
  override_dir="$(compute_run_dir "${variable}=${override}")"
  if [[ "${override_dir}" == "${default_run_dir}" ]]; then
    fail "${variable} override still uses ${override_dir}"
  elif [[ "${override_dir}" == "$(compute_run_dir "${variable}=$((override + 1))")" ]]; then
    fail "${variable} overrides ${override} and $((override + 1)) share ${override_dir}"
  else
    pass "${variable} override isolates RUN_DIR"
  fi
done < <(
  printf '%s\n' PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT=8700 PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT=8701
  cut -d ' ' -f 2 <<< "${emulator_rows}"
)

# The table, the packages, and compose.yaml name the same emulators, and each
# service takes its port from the variable of its row.
emulator_packages="$(find "${PUBLIRA_E2E_DIR}/../emulators" -mindepth 2 -maxdepth 2 -name package.json -printf '%h\n' | xargs -n 1 basename | sort)"
emulator_services="$(sed -n 's|^ *APP_PATH: emulators/||p' "${PUBLIRA_E2E_DIR}/compose.yaml" | sort)"
emulator_names="$(cut -d ' ' -f 1 <<< "${emulator_rows}" | sort)"
if [[ "${emulator_names}" == "${emulator_packages}" && "${emulator_names}" == "${emulator_services}" ]]; then
  pass "E2E_EMULATORS, emulators/, and compose.yaml name the same emulators"
else
  fail "E2E_EMULATORS names $(paste -sd ' ' <<< "${emulator_names}"), emulators/ holds $(paste -sd ' ' <<< "${emulator_packages}"), and compose.yaml builds $(paste -sd ' ' <<< "${emulator_services}")"
fi
while read -r name port; do
  service="$(sed -n "/^  ${name}:\$/,/^\$/p" "${PUBLIRA_E2E_DIR}/compose.yaml")"
  if grep -qF "PORT: \"\${${port%%=*}:-}\"" <<< "${service}" &&
    grep -qF "com.publira.e2e.host-port: \"\${${port%%=*}:-}\"" <<< "${service}"; then
    pass "the ${name} service takes its port from ${port%%=*}"
  else
    fail "the ${name} service does not take its port and its label from ${port%%=*}"
  fi
done <<< "${emulator_rows}"

# The longest name a stack gets: a Compose project name of its own, and every
# port of five digits.
longest_env=(COMPOSE_PROJECT_NAME=publira-e2e-a-project-named-after-a-worktree-and-its-branch)
while read -r variable; do
  longest_env+=("${variable}=$((20000 + ${#longest_env[@]}))")
done < <(grep -oE 'PUBLIRA_E2E_[A-Z_]+_PORT' "${LIB}" | sort -u)
longest_dir="$(basename "$(compute_run_dir "${longest_env[@]}")")"
if ((${#longest_dir} <= 255)); then
  pass "RUN_DIR stays within the 255 bytes a file name may have"
else
  fail "RUN_DIR is ${#longest_dir} bytes, more than the 255 a file name may have: ${longest_dir}"
fi

opensearch_override_dir="$(compute_run_dir PUBLIRA_E2E_OPENSEARCH_PORT=9211)"
if [[ "${opensearch_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_OPENSEARCH_PORT override still uses ${opensearch_override_dir}"
elif [[ "${opensearch_override_dir}" != *"-os9211-"* ]]; then
  fail "PUBLIRA_E2E_OPENSEARCH_PORT override dir ${opensearch_override_dir} does not encode os9211"
else
  pass "PUBLIRA_E2E_OPENSEARCH_PORT override isolates RUN_DIR"
fi

jaeger_override_dir="$(compute_run_dir PUBLIRA_E2E_JAEGER_QUERY_PORT=16697)"
if [[ "${jaeger_override_dir}" == "${default_run_dir}" ]]; then
  fail "PUBLIRA_E2E_JAEGER_QUERY_PORT override still uses ${jaeger_override_dir}"
elif [[ "${jaeger_override_dir}" != *"-jg4319-16697-"* ]]; then
  fail "PUBLIRA_E2E_JAEGER_QUERY_PORT override dir ${jaeger_override_dir} does not encode jg4319-16697"
else
  pass "PUBLIRA_E2E_JAEGER_QUERY_PORT override isolates RUN_DIR"
fi

# The search engine a run selects, the URL it saves for it, and what it hands
# compose.
search_env() {
  stack_env "$@" bash -c 'source "$1"; printf "%s|%s|%s" "$PUBLIRA_E2E_SEARCH_BACKEND" "${PUBLIRA_E2E_OPENSEARCH_URL-}" "$COMPOSE_PROFILES"' bash "${LIB}"
}

default_search="$(search_env PUBLIRA_E2E_OPENSEARCH_URL=http://opensearch:9200 COMPOSE_PROFILES=search)"
if [[ "${default_search}" == "sql||" ]]; then
  pass "a run defaults to the SQL engine and ignores an inherited engine"
else
  fail "default search environment is ${default_search}, want sql||"
fi

opensearch_search="$(search_env PUBLIRA_E2E_SEARCH_BACKEND=opensearch PUBLIRA_E2E_OPENSEARCH_PORT=9211 PUBLIRA_E2E_OPENSEARCH_URL=http://opensearch:9200)"
if [[ "${opensearch_search}" == "opensearch|http://127.0.0.1:9211|search" ]]; then
  pass "PUBLIRA_E2E_SEARCH_BACKEND=opensearch saves this run's engine"
else
  fail "opensearch search environment is ${opensearch_search}, want opensearch|http://127.0.0.1:9211|search"
fi

if search_env PUBLIRA_E2E_SEARCH_BACKEND=elastic > /dev/null 2>&1; then
  fail "PUBLIRA_E2E_SEARCH_BACKEND=elastic was accepted"
else
  pass "an unknown PUBLIRA_E2E_SEARCH_BACKEND is refused"
fi

project_override_dir="$(compute_run_dir COMPOSE_PROJECT_NAME=publira-e2e-alt)"
if [[ "${project_override_dir}" == "${default_run_dir}" ]]; then
  fail "COMPOSE_PROJECT_NAME override still uses ${project_override_dir}"
elif [[ "${project_override_dir}" != *"/publira-e2e-alt-"* ]]; then
  fail "COMPOSE_PROJECT_NAME override dir ${project_override_dir} does not encode project"
else
  pass "COMPOSE_PROJECT_NAME override isolates RUN_DIR"
fi

explicit_dir="$(compute_run_dir PUBLIRA_E2E_RUN_DIR=/tmp/publira-e2e-explicit PUBLIRA_E2E_WEB_STOREFRONT_PORT=3001)"
if [[ "${explicit_dir}" == "/tmp/publira-e2e-explicit" ]]; then
  pass "explicit PUBLIRA_E2E_RUN_DIR wins over port overrides"
else
  fail "explicit PUBLIRA_E2E_RUN_DIR became ${explicit_dir}"
fi

if [[ "${host_override_dir}" == "${api_override_dir}" ]]; then
  fail "distinct port overrides collapsed to ${host_override_dir}"
else
  pass "distinct port overrides get distinct RUN_DIRs"
fi

compute_redis_url() {
  stack_env "$@" bash -c 'source "$1"; printf %s "$PUBLIRA_REDIS_URL"' bash "${LIB}"
}

default_redis="$(compute_redis_url PUBLIRA_REDIS_URL=redis://redis:6379)"
if [[ "${default_redis}" == "redis://127.0.0.1:6380" ]]; then
  pass "ambient PUBLIRA_REDIS_URL does not override E2E Redis"
else
  fail "ambient PUBLIRA_REDIS_URL leaked through as ${default_redis}"
fi

port_redis="$(compute_redis_url PUBLIRA_E2E_REDIS_PORT=6381 PUBLIRA_REDIS_URL=redis://redis:6379)"
if [[ "${port_redis}" == "redis://127.0.0.1:6381" ]]; then
  pass "PUBLIRA_E2E_REDIS_PORT drives PUBLIRA_REDIS_URL"
else
  fail "PUBLIRA_E2E_REDIS_PORT=6381 produced PUBLIRA_REDIS_URL=${port_redis}"
fi

app_redis="$(stack_env PNCH_REDIS_URL=redis://redis:6379 bash -c 'source "$1"; printf %s "$PNCH_REDIS_URL"' bash "${LIB}")"
if [[ "${app_redis}" == "redis://127.0.0.1:6380" ]]; then
  pass "the apps' PNCH_REDIS_URL is the E2E Redis, not the ambient one"
else
  fail "ambient PNCH_REDIS_URL leaked through as ${app_redis}"
fi

# The devcontainer exports every role's URL on db:5432; none of them may reach
# the stack, whose API and worker would otherwise run on the development
# database while the suite migrates and asserts on its own.
role_urls="$(stack_env \
  PUBLIRA_E2E_POSTGRES_PORT=5439 \
  PUBLIRA_PUBLIC_DB_URL=postgres://publira_public:publicpass@db:5432/publira \
  PUBLIRA_ADMIN_DB_URL=postgres://publira_admin:adminpass@db:5432/publira \
  PUBLIRA_PLATFORM_DB_URL=postgres://publira_platform:platformpass@db:5432/publira \
  PUBLIRA_WORKER_DB_URL=postgres://publira_outbox:outboxpass@db:5432/publira \
  PUBLIRA_TICKER_DB_URL=postgres://publira_ticker:tickerpass@db:5432/publira \
  PUBLIRA_CONTENT_STATS_DB_URL=postgres://publira_content_stats:contentstatspass@db:5432/publira \
  bash -c 'source "$1"; printf "%s\n" "$PUBLIRA_PUBLIC_DB_URL" "$PUBLIRA_ADMIN_DB_URL" "$PUBLIRA_PLATFORM_DB_URL" "$PUBLIRA_WORKER_DB_URL" "$PUBLIRA_TICKER_DB_URL" "$PUBLIRA_CONTENT_STATS_DB_URL"' bash "${LIB}")"
expected_role_urls="postgres://publira_public:publicpass@127.0.0.1:5439/publira?sslmode=disable
postgres://publira_admin:adminpass@127.0.0.1:5439/publira?sslmode=disable
postgres://publira_platform:platformpass@127.0.0.1:5439/publira?sslmode=disable
postgres://publira_outbox:outboxpass@127.0.0.1:5439/publira?sslmode=disable
postgres://publira_ticker:tickerpass@127.0.0.1:5439/publira?sslmode=disable
postgres://publira_content_stats:contentstatspass@127.0.0.1:5439/publira?sslmode=disable"
if [[ "${role_urls}" == "${expected_role_urls}" ]]; then
  pass "ambient role URLs do not override the E2E PostgreSQL"
else
  fail "ambient role URLs leaked through as: ${role_urls}"
fi

compute_s3_endpoint() {
  stack_env "$@" bash -c 'source "$1"; printf %s "$PUBLIRA_S3_ENDPOINT"' bash "${LIB}"
}

default_s3_endpoint="$(compute_s3_endpoint PUBLIRA_S3_ENDPOINT=http://rustfs:9000)"
if [[ "${default_s3_endpoint}" == "http://127.0.0.1:9003" ]]; then
  pass "ambient PUBLIRA_S3_ENDPOINT does not override E2E RustFS"
else
  fail "ambient PUBLIRA_S3_ENDPOINT leaked through as ${default_s3_endpoint}"
fi

port_s3_endpoint="$(compute_s3_endpoint PUBLIRA_E2E_RUSTFS_PORT=9004 PUBLIRA_S3_ENDPOINT=http://rustfs:9000)"
if [[ "${port_s3_endpoint}" == "http://127.0.0.1:9004" ]]; then
  pass "PUBLIRA_E2E_RUSTFS_PORT drives PUBLIRA_S3_ENDPOINT"
else
  fail "PUBLIRA_E2E_RUSTFS_PORT=9004 produced PUBLIRA_S3_ENDPOINT=${port_s3_endpoint}"
fi

# Whether the stack traces, where its spans go, where a spec reads them back,
# and what it hands compose.
tracing_env() {
  stack_env "$@" bash -c 'source "$1"; printf "%s|%s|%s|%s" "${PUBLIRA_TRACING_ENABLED-unset}" "${OTEL_EXPORTER_OTLP_ENDPOINT-unset}" "${PUBLIRA_E2E_JAEGER_BASE_URL-unset}" "$COMPOSE_PROFILES"' bash "${LIB}"
}

default_tracing="$(tracing_env PUBLIRA_TRACING_ENABLED=true OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318)"
if [[ "${default_tracing}" == unset\|*\|unset\| ]]; then
  pass "ambient PUBLIRA_TRACING_ENABLED does not reach the stack's processes"
else
  fail "default tracing environment is ${default_tracing}, want tracing unset and no profile"
fi

on_tracing="$(tracing_env PUBLIRA_E2E_TRACING=on PUBLIRA_E2E_JAEGER_OTLP_PORT=4329 PUBLIRA_E2E_JAEGER_QUERY_PORT=16697 OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318 OTEL_SERVICE_NAME=dev)"
if [[ "${on_tracing}" == "true|http://127.0.0.1:4329|http://127.0.0.1:16697|tracing" ]]; then
  pass "PUBLIRA_E2E_TRACING=on sends the spans to this run's Jaeger"
else
  fail "on tracing environment is ${on_tracing}, want true|http://127.0.0.1:4329|http://127.0.0.1:16697|tracing"
fi

both_profiles="$(tracing_env PUBLIRA_E2E_TRACING=on PUBLIRA_E2E_SEARCH_BACKEND=opensearch)"
if [[ "${both_profiles}" == *"|search,tracing" ]]; then
  pass "a run on OpenSearch that traces starts both profiles"
else
  fail "opensearch with tracing hands compose ${both_profiles##*|}, want search,tracing"
fi

if tracing_env PUBLIRA_E2E_TRACING=true > /dev/null 2>&1; then
  fail "PUBLIRA_E2E_TRACING=true was accepted"
else
  pass "a PUBLIRA_E2E_TRACING other than on or off is refused"
fi

# App teardown. Dedicated temp RUN_DIRs so this never overwrites a live
# stack's pid files (run.sh invokes us before locking).
pid_root="$(mktemp -d "${TMPDIR:-/tmp}/publira-e2e-libtest-pids.XXXXXX")"
started_groups=()
cleanup_groups() {
  local pgid
  for pgid in "${started_groups[@]}"; do
    kill -s KILL -- "-${pgid}" 2> /dev/null || true
  done
  rm -rf "${pid_root}"
}
trap cleanup_groups EXIT

# Runs lib.sh functions against the RUN_DIR named by the first argument.
in_run_dir() {
  local run_dir="$1"
  shift
  stack_env PUBLIRA_E2E_RUN_DIR="${pid_root}/${run_dir}" bash -c '
    source "$1"
    ensure_run_dirs
    shift
    eval "$@"
  ' bash "${LIB}" "$@"
}

# Starts a stand-in app and sets stand_in_pgid to the process group it runs in.
start_stand_in() {
  local run_dir="$1" name="$2"
  shift 2
  in_run_dir "${run_dir}" "$(printf '%q ' start_process_group "${name}" "${pid_root}" "${pid_root}/${name}.log" "$@")"
  stand_in_pgid="$(sed -n '1p' "${pid_root}/${run_dir}/pids/${name}.pid")"
  started_groups+=("${stand_in_pgid}")
}

group_alive() {
  kill -0 -- "-$1" 2> /dev/null
}

wait_for_group_size() {
  local pgid="$1" expected="$2" _
  for _ in $(seq 1 100); do
    [[ "$(ps -A -o pgid= | awk -v pgid="${pgid}" '$1 == pgid' | grep -c .)" == "${expected}" ]] && return 0
    sleep 0.1
  done
  return 1
}

port_listening() {
  ss -ltn 2> /dev/null | grep -E ":$1\\b" > /dev/null
}

# Two stacks, two stand-ins: one stack's teardown must not reach the other's.
start_stand_in a app sleep 120
pgid_a="${stand_in_pgid}"
start_stand_in b app sleep 120
pgid_b="${stand_in_pgid}"
in_run_dir a stop_pid_file app > /dev/null 2>&1 || true
if group_alive "${pgid_a}"; then
  fail "stack A stand-in (group ${pgid_a}) still running after stop"
else
  pass "stop_pid_file kills only the matching RUN_DIR process"
fi
if group_alive "${pgid_b}"; then
  pass "stop_pid_file leaves the other RUN_DIR process running"
else
  fail "stack B stand-in (group ${pgid_b}) was stopped by stack A"
fi

# The dev-mode shape: the recorded pid forks the process that holds the port,
# the way `next dev` forks `next-server`.
listen_port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
listener="import socket, time; s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', ${listen_port})); s.listen(); time.sleep(300)"
start_stand_in chain web-storefront bash -c 'python3 -c "$1" & wait' bash "${listener}"
pgid_chain="${stand_in_pgid}"
wait_for_group_size "${pgid_chain}" 2 || fail "the forking stand-in did not reach two processes"
for _ in $(seq 1 50); do
  port_listening "${listen_port}" && break
  sleep 0.1
done
port_listening "${listen_port}" || fail "the forked stand-in never listened on ${listen_port}"
in_run_dir chain stop_pid_file web-storefront > /dev/null 2>&1 || true
if group_alive "${pgid_chain}"; then
  fail "a descendant of the recorded pid survived the stop"
elif port_listening "${listen_port}"; then
  fail "port ${listen_port} is still listening after the stop"
else
  pass "stop_pid_file ends the descendants of the recorded pid and frees their port"
fi
[[ ! -e "${pid_root}/chain/pids/web-storefront.pid" ]] || fail "the pid file of a stopped app was kept"

# The recorded pid has exited and its child still runs under the same group.
start_stand_in orphan app bash -c 'sleep 300 & exit 0'
pgid_orphan="${stand_in_pgid}"
wait_for_group_size "${pgid_orphan}" 1 || fail "the stand-in leader did not exit"
in_run_dir orphan stop_pid_file app > /dev/null 2>&1 || true
if group_alive "${pgid_orphan}"; then
  fail "a descendant outlived the stop after the recorded pid had exited"
else
  pass "stop_pid_file ends the group after the recorded pid has exited"
fi

# A group the signals cannot end keeps its pid file, so a repeated teardown can
# finish it.
start_stand_in stubborn app sleep 120
pgid_stubborn="${stand_in_pgid}"
if in_run_dir stubborn 'kill() { [[ "$1" == "-0" ]] && builtin kill "$@"; }; wait_for_process_group_exit() { false; }; stop_pid_file app' > /dev/null 2>&1; then
  fail "stop_pid_file reported success while the group survived"
fi
if [[ -e "${pid_root}/stubborn/pids/app.pid" ]] && group_alive "${pgid_stubborn}"; then
  pass "a group that survives the stop keeps its pid file"
else
  fail "the pid file of a surviving group was removed"
fi
in_run_dir stubborn stop_pid_file app > /dev/null 2>&1 || true
if group_alive "${pgid_stubborn}" || [[ -e "${pid_root}/stubborn/pids/app.pid" ]]; then
  fail "a repeated stop did not finish what the first one left"
else
  pass "a repeated stop finishes an incomplete one"
fi

# A leader whose parent never reaps it stays a zombie in its group.
zombie_parent_out="${pid_root}/zombie-parent.out"
python3 -c '
import os, time
pid = os.fork()
if pid == 0:
    os.setpgid(0, 0)
    os.execvp("sleep", ["sleep", "300"])
print(pid, flush=True)
time.sleep(300)
' > "${zombie_parent_out}" &
zombie_parent=$!
for _ in $(seq 1 50); do
  [[ -s "${zombie_parent_out}" ]] && break
  sleep 0.1
done
pgid_zombie="$(< "${zombie_parent_out}")"
started_groups+=("${pgid_zombie}")
in_run_dir zombie "$(printf '%q ' write_pid app "${pgid_zombie}")"
kill -s KILL "${pgid_zombie}"
if in_run_dir zombie stop_pid_file app > /dev/null 2>&1 && [[ ! -e "${pid_root}/zombie/pids/app.pid" ]]; then
  pass "a group left with only an unreaped zombie counts as stopped"
else
  fail "stop_pid_file treated an unreaped zombie as a surviving process"
fi
kill "${zombie_parent}" 2> /dev/null || true
wait "${zombie_parent}" 2> /dev/null || true

# A pid file whose start time no longer matches names a reused pid.
start_stand_in reused app sleep 120
pgid_reused="${stand_in_pgid}"
printf '%s\n%s\n' "${pgid_reused}" "Thu Jan  1 00:00:00 1970" > "${pid_root}/reused/pids/app.pid"
in_run_dir reused stop_pid_file app > /dev/null 2>&1 || true
if group_alive "${pgid_reused}"; then
  pass "stop_pid_file does not signal a group whose leader was started at another time"
else
  fail "stop_pid_file signalled a reused pid"
fi
[[ ! -e "${pid_root}/reused/pids/app.pid" ]] || fail "the pid file of a reused pid was kept"

# A second start must not take the pid file from the first process, whether or
# not that one answers its readiness URL yet.
start_stand_in twice app sleep 120
pgid_twice="${stand_in_pgid}"
start_stand_in twice app touch "${pid_root}/second-start"
if [[ "${stand_in_pgid}" != "${pgid_twice}" ]]; then
  fail "a second start replaced the recorded pid ${pgid_twice} with ${stand_in_pgid}"
elif [[ -e "${pid_root}/second-start" ]]; then
  fail "a second start ran a second process"
else
  pass "start_process_group leaves a process that is still running alone"
fi
in_run_dir twice stop_pid_file app > /dev/null 2>&1 || true
! group_alive "${pgid_twice}" || fail "the process started first survived the stop"

# Neither a process that has exited nor a reused pid holds up a start.
start_stand_in restarted app true
wait_for_group_size "${stand_in_pgid}" 0 || fail "the short-lived stand-in did not exit"
start_stand_in restarted app sleep 120
if group_alive "${stand_in_pgid}"; then
  pass "start_process_group starts a process again after the recorded one has exited"
else
  fail "a pid file left by an exited process prevented a start"
fi
pgid_restarted="${stand_in_pgid}"
printf '%s\n%s\n' "${pgid_restarted}" "Thu Jan  1 00:00:00 1970" > "${pid_root}/restarted/pids/app.pid"
start_stand_in restarted app sleep 120
if [[ "${stand_in_pgid}" != "${pgid_restarted}" ]]; then
  pass "start_process_group does not take a reused pid for the recorded process"
else
  fail "a pid file naming a reused pid prevented a start"
fi

trap - EXIT
cleanup_groups

# Every acquire asks docker who publishes the data ports, so a stand-in answers
# for the daemon and another worktree's stack cannot decide these checks.
stub_dir="$(mktemp -d "${TMPDIR:-/tmp}/publira-e2e-libtest-docker.XXXXXX")"
cat > "${stub_dir}/docker" << 'STUB'
#!/usr/bin/env bash
# Answers the three `docker ps` queries lib.sh makes.
# PUBLIRA_STUB_STACK_PRESENT=1 gives the compose project containers, whose
# run-directory label is PUBLIRA_STUB_STACK_RUN_DIR — empty for containers these
# scripts did not create. PUBLIRA_STUB_PORT_PROJECT is the compose project
# publishing the queried port, and PUBLIRA_STUB_SERVICE_PORT the port the
# project's container for the queried service is labelled with. Any other
# command, such as the `compose down` of a teardown, is appended to
# PUBLIRA_STUB_LOG and does nothing.
# The first PUBLIRA_STUB_FAILURES runs of the compose command
# PUBLIRA_STUB_FAILING_COMMAND fail.
set -euo pipefail
if [[ "${1:-}" != "ps" ]]; then
  if [[ -n "${PUBLIRA_STUB_LOG:-}" ]]; then
    printf '%s\n' "$*" >> "${PUBLIRA_STUB_LOG}"
  fi
  # `compose -f <file> -p <project> <command>`, as lib.sh calls it.
  if [[ -n "${PUBLIRA_STUB_FAILING_COMMAND:-}" && "${6:-}" == "${PUBLIRA_STUB_FAILING_COMMAND}" ]]; then
    runs="$(grep -cE "^compose .* ${6}( |\$)" "${PUBLIRA_STUB_LOG}")"
    if ((runs <= PUBLIRA_STUB_FAILURES)); then
      echo "stub: compose ${6} failed" >&2
      exit 1
    fi
  fi
  exit 0
fi
for arg in "$@"; do
  if [[ "${arg}" == publish=* ]]; then
    if [[ -n "${PUBLIRA_STUB_PORT_PROJECT:-}" ]]; then
      printf '%s\n' "${PUBLIRA_STUB_PORT_PROJECT}"
    fi
    exit 0
  fi
  if [[ "${arg}" == label=com.publira.e2e.host-port=* ]]; then
    if [[ "${arg##*=}" == "${PUBLIRA_STUB_SERVICE_PORT:-}" ]]; then
      echo 0123456789ab
    fi
    exit 0
  fi
done
if [[ "${PUBLIRA_STUB_STACK_PRESENT:-0}" == "1" ]]; then
  printf '%s\n' "${PUBLIRA_STUB_STACK_RUN_DIR:-}"
fi
STUB
chmod +x "${stub_dir}/docker"
PATH="${stub_dir}:${PATH}"

# Lease outlives the acquiring shell (up.sh exits, stack stays). A foreign
# PUBLIRA_E2E_RUN_DIR must not acquire or release; the owner leftover down may.
lock_project="publira-e2e-libtest-$$"
lease_root="$(mktemp -d "${TMPDIR:-/tmp}/publira-e2e-libtest-lease.XXXXXX")"
lease_a="${lease_root}/a"
lease_b="${lease_root}/b"
lock_err="$(mktemp)"
cleanup_lease() {
  stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
    source "$1"
    release_e2e_lease || true
  ' bash "${LIB}" > /dev/null 2>&1 || true
  stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}-other" bash -c '
    source "$1"
    release_e2e_lease || true
  ' bash "${LIB}" > /dev/null 2>&1 || true
  rm -rf "${lease_root}"
  rm -f "${lock_err}"
  rm -f "${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}.lock" "${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}.lease"
  rm -f "${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}-other.lock" "${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}-other.lease"
  rm -rf "${stub_dir}"
}
trap cleanup_lease EXIT

if ! stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  acquire_e2e_lock
' bash "${LIB}"; then
  fail "owner acquire did not start a lease holder"
else
  pass "acquire starts a lease holder that outlives the shell"
fi

if stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  acquire_e2e_lock
' bash "${LIB}"; then
  pass "same PUBLIRA_E2E_RUN_DIR joins the leftover lease"
else
  fail "owner leftover acquire (up then start-apps) was refused"
fi

if stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  acquire_e2e_lock
' bash "${LIB}" > "${lock_err}" 2>&1; then
  fail "foreign PUBLIRA_E2E_RUN_DIR acquire succeeded after owner up"
else
  if grep -q "already in use" "${lock_err}"; then
    pass "foreign PUBLIRA_E2E_RUN_DIR acquire is refused while the stack lease lives"
  else
    fail "foreign acquire failed without 'already in use': $(cat "${lock_err}")"
  fi
fi

if stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  require_e2e_owner_or_free
  release_e2e_lease
' bash "${LIB}" > "${lock_err}" 2>&1; then
  fail "foreign down/release succeeded after owner up"
else
  if grep -q "already in use" "${lock_err}"; then
    pass "foreign down is refused after up.sh exits"
  else
    fail "foreign down failed without 'already in use': $(cat "${lock_err}")"
  fi
fi

if stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  require_e2e_owner_or_free
  release_e2e_lease
' bash "${LIB}"; then
  pass "owner leftover down releases the lease"
else
  fail "owner leftover down was refused"
fi

if stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}-other" bash -c '
  source "$1"
  acquire_e2e_lock
  release_e2e_lease
' bash "${LIB}"; then
  pass "distinct COMPOSE_PROJECT_NAME takes its own lease"
else
  fail "distinct COMPOSE_PROJECT_NAME could not acquire lease"
fi

if stack_env PUBLIRA_E2E_LOCK_HELD=1 PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
  source "$1"
  acquire_e2e_lock
' bash "${LIB}"; then
  pass "PUBLIRA_E2E_LOCK_HELD=1 skips re-acquire"
else
  fail "PUBLIRA_E2E_LOCK_HELD=1 still tried to take the lease"
fi

# Teardown deletes the lease file, so a holder that outlives it can no longer be
# named and every later run is refused with nothing to act on.
lock_file="${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}.lock"
lease_file="${PUBLIRA_E2E_DIR}/.run/locks/${lock_project}.lease"

# Reports its own failure so a stuck lock ends the check instead of the script.
take_lease() {
  if stack_env PUBLIRA_E2E_RUN_DIR="$1" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
    source "$1"
    acquire_e2e_lock
  ' bash "${LIB}" > "${lock_err}" 2>&1; then
    return 0
  fi
  fail "could not take the ${lock_project} lease for $1: $(cat "${lock_err}")"
  return 1
}

lock_is_free() {
  flock -n "${lock_file}" true 2> /dev/null
}

wait_lock_free() {
  local _
  for _ in $(seq 1 30); do
    if lock_is_free; then
      return 0
    fi
    sleep 0.1
  done
  return 1
}

if ! command -v flock > /dev/null 2>&1; then
  printf '[e2e] lib_test skip: flock unavailable, lock reclaim checks not run\n'
else
  # The recorded pid must be the only process with the lock open. A `sleep`
  # child would inherit fd 9 and keep the flock after teardown kills the holder.
  if take_lease "${lease_a}"; then
    holder_pid="$(sed -n '2p' "${lease_file}")"
    kill -9 "${holder_pid}" 2> /dev/null || true
    if wait_lock_free; then
      pass "killing the lease holder frees the compose-project lock"
    else
      fail "lock still held after killing holder ${holder_pid} (a child inherited fd 9)"
    fi
    rm -f "${lease_file}"
  fi

  # `pnpm down:e2e` run after the lease file is already gone.
  if take_lease "${lease_a}"; then
    orphan_pid="$(sed -n '2p' "${lease_file}")"
    rm -f "${lease_file}"
    if stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
      source "$1"
      require_e2e_owner_or_free
      release_e2e_lease
    ' bash "${LIB}" > "${lock_err}" 2>&1 && lock_is_free; then
      pass "down reclaims a lock holder orphaned by a missing lease file"
    else
      fail "orphaned holder ${orphan_pid} survived down: $(cat "${lock_err}")"
    fi

    if stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
      source "$1"
      acquire_e2e_lock
      release_e2e_lease
    ' bash "${LIB}"; then
      pass "the next run acquires the lock after down reclaimed the orphan"
    else
      fail "acquire still refused after down reclaimed the orphan"
    fi
  fi

  # Acquire never reclaims — a holder may be mid-startup with its lease file not
  # yet written — so the refusal has to hand over the pid and the way out.
  if take_lease "${lease_a}"; then
    stuck_pid="$(sed -n '2p' "${lease_file}")"
    rm -f "${lease_file}"
    if stack_env PUBLIRA_E2E_RUN_DIR="${lease_b}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
      source "$1"
      acquire_e2e_lock
    ' bash "${LIB}" > "${lock_err}" 2>&1; then
      fail "acquire succeeded while an orphaned holder still held the lock"
    elif grep -q "held by pid(s) .*${stuck_pid}" "${lock_err}" && grep -q "pnpm down:e2e" "${lock_err}"; then
      pass "acquire refusal names the orphaned holder and the recovery command"
    else
      fail "acquire refusal does not identify the holder: $(cat "${lock_err}")"
    fi
    stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${lock_project}" bash -c '
      source "$1"
      release_e2e_lease
    ' bash "${LIB}" > /dev/null 2>&1 || true
  fi

  # Reached through a symlinked repository path, PUBLIRA_E2E_LOCK_FILE keeps the logical
  # path while /proc reports the physical one. The holder must still be found.
  link_project="${lock_project}-link"
  link_root="$(mktemp -d "${TMPDIR:-/tmp}/publira-e2e-libtest-link.XXXXXX")"
  ln -s "${PUBLIRA_E2E_DIR}" "${link_root}/e2e"
  if stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${link_project}" bash -c '
    source "$1"
    acquire_e2e_lock
    rm -f "${PUBLIRA_E2E_LEASE_FILE}"
    release_e2e_lease
  ' bash "${link_root}/e2e/scripts/lib.sh" > "${lock_err}" 2>&1; then
    pass "orphan reclaim works through a symlinked repository path"
  else
    fail "symlinked repository path could not reclaim: $(cat "${lock_err}")"
    stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" COMPOSE_PROJECT_NAME="${link_project}" bash -c '
      source "$1"
      release_e2e_lease
    ' bash "${LIB}" > /dev/null 2>&1 || true
  fi
  rm -rf "${link_root}"
  rm -f "${PUBLIRA_E2E_DIR}/.run/locks/${link_project}.lock" "${PUBLIRA_E2E_DIR}/.run/locks/${link_project}.lease"
fi

# A stack outlives its lease holder: kill the holder and the containers stay up,
# the ports stay bound, and Postgres keeps answering. Ownership is therefore read
# off the containers too, which the `docker` stand-in answers for here.
stack_project="${lock_project}-stack"

cleanup_stack_checks() {
  cleanup_lease
  rm -f "${PUBLIRA_E2E_DIR}/.run/locks/${stack_project}.lock" "${PUBLIRA_E2E_DIR}/.run/locks/${stack_project}.lease"
}
trap cleanup_stack_checks EXIT

# acquire_e2e_lock as `pnpm up:e2e` and `pnpm setup:e2e:db` reach it, with the stub
# describing what is up. Extra NAME=value arguments configure that stub.
acquire_with_stub() {
  local run_dir="$1"
  shift
  stack_env \
    PUBLIRA_E2E_RUN_DIR="${run_dir}" \
    COMPOSE_PROJECT_NAME="${stack_project}" \
    "$@" \
    bash -c '
      source "$1"
      acquire_e2e_lock
    ' bash "${LIB}"
}

release_stack_lease() {
  stack_env \
    PUBLIRA_E2E_RUN_DIR="$1" \
    COMPOSE_PROJECT_NAME="${stack_project}" \
    bash -c '
      source "$1"
      release_e2e_lease
    ' bash "${LIB}" > /dev/null 2>&1 || true
}

if acquire_with_stub "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR="${lease_a}" \
  > "${lock_err}" 2>&1; then
  fail "acquire took the project while another run's stack was up"
  release_stack_lease "${lease_b}"
elif grep -q "stack owned by ${lease_a}" "${lock_err}" &&
  grep -q "COMPOSE_PROJECT_NAME and PUBLIRA_E2E_\*_PORT" "${lock_err}"; then
  pass "a running stack with no lease holder refuses a foreign run"
else
  fail "foreign stack refusal does not name the owner and the way out: $(cat "${lock_err}")"
fi

if acquire_with_stub "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 > "${lock_err}" 2>&1; then
  fail "acquire took the project while unlabelled containers were up"
  release_stack_lease "${lease_b}"
elif grep -q "did not create" "${lock_err}" && grep -q "pnpm down:e2e" "${lock_err}"; then
  pass "containers with no run-directory label refuse the run and name the recovery"
else
  fail "unlabelled stack refusal does not point at teardown: $(cat "${lock_err}")"
fi

if acquire_with_stub "${lease_b}" PUBLIRA_STUB_PORT_PROJECT="${stack_project}-other" \
  > "${lock_err}" 2>&1; then
  fail "acquire took the project while another one published its Postgres port"
  release_stack_lease "${lease_b}"
elif grep -q "port 5433 is published by compose project ${stack_project}-other" "${lock_err}"; then
  pass "a data port published by another compose project refuses the run"
else
  fail "port refusal does not name the port and its project: $(cat "${lock_err}")"
fi

if acquire_with_stub "${lease_a}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR="${lease_a}" \
  > "${lock_err}" 2>&1; then
  pass "the run that owns the stack acquires after its lease holder is gone"
  release_stack_lease "${lease_a}"
else
  fail "owner was refused its own stack: $(cat "${lock_err}")"
fi

if acquire_with_stub "${lease_a}" > "${lock_err}" 2>&1; then
  pass "a run on a project with no stack is unaffected"
  release_stack_lease "${lease_a}"
else
  fail "acquire was refused with no stack up: $(cat "${lock_err}")"
fi

# Teardown reads the containers as acquire does, because a lease holder that
# is gone leaves another worktree's stack up and in use.
teardown_log="$(mktemp)"

# A teardown script as `pnpm down:e2e` and `pnpm stop:e2e:apps` run it, with the
# stub describing what is up and recording what the script tries to remove.
teardown_with_stub() {
  local script="$1" run_dir="$2"
  shift 2
  : > "${teardown_log}"
  stack_env \
    PUBLIRA_E2E_RUN_DIR="${run_dir}" \
    COMPOSE_PROJECT_NAME="${stack_project}" \
    PUBLIRA_STUB_LOG="${teardown_log}" \
    "$@" \
    bash "${PUBLIRA_E2E_SCRIPTS_DIR}/${script}"
}

if teardown_with_stub down.sh "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR="${lease_a}" \
  > "${lock_err}" 2>&1; then
  fail "down from another run directory tore down a stack with no lease holder"
elif [[ -s "${teardown_log}" ]]; then
  fail "a refused down still ran: $(cat "${teardown_log}")"
elif grep -q "stack of ${lease_a}" "${lock_err}"; then
  pass "down from another run directory leaves a stack with no lease holder in place"
else
  fail "foreign down refusal does not name the owner: $(cat "${lock_err}")"
fi

if teardown_with_stub stop-apps.sh "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR="${lease_a}" \
  > "${lock_err}" 2>&1; then
  fail "stop-apps from another run directory ran against a stack with no lease holder"
elif grep -q "stack of ${lease_a}" "${lock_err}"; then
  pass "stop-apps from another run directory leaves the stack's processes in place"
else
  fail "foreign stop-apps refusal does not name the owner: $(cat "${lock_err}")"
fi

if teardown_with_stub down.sh "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR=$'\n'"${lease_a}" \
  > "${lock_err}" 2>&1; then
  fail "down removed another run's container because an unlabelled one sat beside it"
elif [[ -s "${teardown_log}" ]]; then
  fail "a refused down still ran: $(cat "${teardown_log}")"
elif grep -q "stack of ${lease_a}" "${lock_err}"; then
  pass "an unlabelled container beside another run's stack does not let down remove it"
else
  fail "mixed-stack down refusal does not name the owner: $(cat "${lock_err}")"
fi

if teardown_with_stub down.sh "${lease_a}" PUBLIRA_STUB_STACK_PRESENT=1 PUBLIRA_STUB_STACK_RUN_DIR="${lease_a}" \
  > "${lock_err}" 2>&1 && grep -q "compose .* down -v" "${teardown_log}"; then
  pass "down from the run that owns the stack tears it down"
else
  fail "owner down did not remove its stack: $(cat "${lock_err}") $(cat "${teardown_log}")"
fi

if teardown_with_stub down.sh "${lease_b}" PUBLIRA_STUB_STACK_PRESENT=1 \
  > "${lock_err}" 2>&1 && grep -q "compose .* down -v" "${teardown_log}"; then
  pass "down removes containers with no run-directory label"
else
  fail "down refused containers these scripts did not create: $(cat "${lock_err}") $(cat "${teardown_log}")"
fi

# The webhook receiver as start-apps.sh and stop-apps.sh run it, on ports
# nothing else uses.
read -r receiver_port receiver_https_port < <(python3 -c '
import socket
sockets = [socket.socket() for _ in range(2)]
for s in sockets:
    s.bind(("127.0.0.1", 0))
print(*(s.getsockname()[1] for s in sockets))')
receiver_env=(
  PUBLIRA_E2E_WEBHOOK_RECEIVER_PORT="${receiver_port}"
  PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_PORT="${receiver_https_port}"
)
cleanup_receiver() {
  teardown_with_stub stop-apps.sh "${lease_a}" > /dev/null 2>&1 || true
  cleanup_stack_checks
}
trap cleanup_receiver EXIT

# The second start comes before the first process answers its readiness URL.
for action in start start start-wait; do
  stack_env PUBLIRA_E2E_RUN_DIR="${lease_a}" "${receiver_env[@]}" \
    bash "${PUBLIRA_E2E_SCRIPTS_DIR}/webhook-receiver.sh" "${action}" > "${lock_err}" 2>&1 ||
    fail "webhook-receiver.sh ${action} failed: $(cat "${lock_err}" "${lease_a}/logs/webhook-receiver.log")"
done
if port_listening "${receiver_port}" && port_listening "${receiver_https_port}"; then
  pass "webhook-receiver.sh starts the receiver on both of its ports"
else
  fail "the webhook receiver does not listen on ${receiver_port} and ${receiver_https_port}"
fi

teardown_with_stub stop-apps.sh "${lease_a}" > "${lock_err}" 2>&1 ||
  fail "stop-apps failed: $(cat "${lock_err}")"
if port_listening "${receiver_port}" || port_listening "${receiver_https_port}"; then
  fail "stop-apps left the webhook receiver listening"
else
  pass "stop-apps stops the webhook receiver"
fi
trap cleanup_stack_checks EXIT
rm -f "${teardown_log}"

# The edge, the browser, and the emulators listen on the host's network, where
# docker reports no published port: up.sh reads the listening sockets instead.
held_port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
python3 -c "import socket, time; s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', ${held_port})); s.listen(); time.sleep(300)" &
held_port_pid=$!
cleanup_port_checks() {
  kill "${held_port_pid}" 2> /dev/null || true
  cleanup_stack_checks
}
trap cleanup_port_checks EXIT
for _ in $(seq 1 50); do
  port_listening "${held_port}" && break
  sleep 0.1
done
port_listening "${held_port}" || fail "the stand-in never listened on ${held_port}"

up_log="${lease_root}/up.log"

# Records the seconds up.sh waits between two attempts instead of taking them.
# The lease holder and the polls of lib.sh, which sleep for years and for
# fractions of a second, keep the real one.
wait_stub_dir="${lease_root}/bin"
mkdir -p "${wait_stub_dir}"
cat > "${wait_stub_dir}/sleep" << STUB
#!/usr/bin/env bash
if [[ "\$1" =~ ^[0-9]{1,2}\$ ]]; then
  printf 'sleep %s\n' "\$1" >> "\${PUBLIRA_STUB_LOG}"
  exit 0
fi
exec "$(command -v sleep)" "\$@"
STUB
chmod +x "${wait_stub_dir}/sleep"

# up.sh as `pnpm up:e2e` runs it, for the named services, with the stub recording
# what it starts. NAME=value arguments come first, then `--` and the services.
up_with_stub() {
  local -a overrides=()
  while [[ "$1" != "--" ]]; do
    overrides+=("$1")
    shift
  done
  shift
  : > "${up_log}"
  stack_env \
    PUBLIRA_E2E_RUN_DIR="${lease_a}" \
    COMPOSE_PROJECT_NAME="${stack_project}" \
    PUBLIRA_STUB_LOG="${up_log}" \
    PATH="${wait_stub_dir}:${PATH}" \
    "${overrides[@]}" \
    bash "${PUBLIRA_E2E_SCRIPTS_DIR}/up.sh" "$@"
}

for host_service in traefik:PUBLIRA_E2E_EDGE_PORT browser:PUBLIRA_E2E_BROWSER_PORT stripe:PUBLIRA_E2E_STRIPE_PORT; do
  service="${host_service%%:*}"
  variable="${host_service#*:}"

  if up_with_stub "${variable}=${held_port}" -- "${service}" > "${lock_err}" 2>&1; then
    fail "up started ${service} on a port something else listens on"
    release_stack_lease "${lease_a}"
  elif [[ -s "${up_log}" ]]; then
    fail "a refused up still ran: $(cat "${up_log}")"
  elif [[ -e "${PUBLIRA_E2E_DIR}/.run/locks/${stack_project}.lease" ]]; then
    fail "a refused up kept the lease of the compose project"
    release_stack_lease "${lease_a}"
  elif grep -q "port ${held_port}, .* override ${variable}" "${lock_err}"; then
    pass "up refuses a port in use for ${service} and names it"
  else
    fail "${service} port refusal does not name the port and its variable: $(cat "${lock_err}")"
  fi

  if up_with_stub "${variable}=${held_port}" PUBLIRA_STUB_SERVICE_PORT="${held_port}" -- "${service}" \
    > "${lock_err}" 2>&1 && grep -q "compose .* up -d" "${up_log}"; then
    pass "up joins this stack's own ${service}"
  else
    fail "up refused the port of this stack's own ${service}: $(cat "${lock_err}")"
  fi
  release_stack_lease "${lease_a}"

  if up_with_stub "${variable}=${held_port}" -- postgres > "${lock_err}" 2>&1 && grep -q "compose .* up -d" "${up_log}"; then
    pass "up without ${service} ignores its port"
  else
    fail "up without ${service} was refused for its port: $(cat "${lock_err}")"
  fi
  release_stack_lease "${lease_a}"
done

# The compose commands and the waits of the last up_with_stub, in order.
up_steps() {
  sed -E 's/^compose -f [^ ]+ -p [^ ]+ ([a-z]+).*/\1/' "${up_log}" | paste -sd ' '
}

# What the last up_with_stub built.
up_built() {
  sed -nE 's/^compose -f [^ ]+ -p [^ ]+ build ?//p' "${up_log}"
}

up_with_stub PUBLIRA_E2E_PREBUILT_EMULATORS=1 -- stripe > "${lock_err}" 2>&1 ||
  fail "up of a prebuilt emulator alone failed: $(cat "${lock_err}")"
release_stack_lease "${lease_a}"
if [[ "$(up_steps)" == "pull up" ]]; then
  pass "up builds nothing for a prebuilt emulator alone"
else
  fail "up of a prebuilt emulator alone ran: $(up_steps)"
fi

for prebuilt in "0:postgres stripe" "1:postgres"; do
  up_with_stub PUBLIRA_E2E_PREBUILT_EMULATORS="${prebuilt%%:*}" -- postgres stripe > "${lock_err}" 2>&1 ||
    fail "up with PUBLIRA_E2E_PREBUILT_EMULATORS=${prebuilt%%:*} failed: $(cat "${lock_err}")"
  release_stack_lease "${lease_a}"
  if [[ "$(up_built)" == "${prebuilt#*:}" ]]; then
    pass "up builds ${prebuilt#*:} with PUBLIRA_E2E_PREBUILT_EMULATORS=${prebuilt%%:*}"
  else
    fail "up with PUBLIRA_E2E_PREBUILT_EMULATORS=${prebuilt%%:*} built $(up_built), want ${prebuilt#*:}"
  fi
done

for image_step in pull build; do
  case "${image_step}" in
    pull)
      retried="pull sleep 5 pull build up"
      given_up="pull sleep 5 pull sleep 10 pull"
      ;;
    build)
      retried="pull build sleep 5 build up"
      given_up="pull build sleep 5 build sleep 10 build"
      ;;
  esac

  if up_with_stub PUBLIRA_STUB_FAILING_COMMAND="${image_step}" PUBLIRA_STUB_FAILURES=1 -- postgres > "${lock_err}" 2>&1 &&
    [[ "$(up_steps)" == "${retried}" ]]; then
    pass "up goes on after a ${image_step} that fails once"
  else
    fail "a ${image_step} that fails once ran: $(up_steps); $(cat "${lock_err}")"
  fi
  release_stack_lease "${lease_a}"

  if up_with_stub PUBLIRA_STUB_FAILING_COMMAND="${image_step}" PUBLIRA_STUB_FAILURES=99 -- postgres > "${lock_err}" 2>&1; then
    fail "up succeeded although every ${image_step} failed"
  elif [[ "$(up_steps)" != "${given_up}" ]]; then
    fail "a ${image_step} that keeps failing ran: $(up_steps)"
  elif grep -q "ERROR: failed to ${image_step} the stack's images after 3 attempts" "${lock_err}"; then
    pass "a ${image_step} that keeps failing ends up and is named"
  else
    fail "the failure does not name the ${image_step}: $(cat "${lock_err}")"
  fi
  release_stack_lease "${lease_a}"
done

if up_with_stub PUBLIRA_STUB_FAILING_COMMAND=up PUBLIRA_STUB_FAILURES=1 -- postgres > "${lock_err}" 2>&1; then
  fail "up succeeded although its containers did not start"
elif [[ "$(up_steps)" == "pull build up logs" ]]; then
  pass "containers that do not start fail up on the first attempt, with their logs"
else
  fail "containers that do not start ran: $(up_steps)"
fi
release_stack_lease "${lease_a}"

trap - EXIT
cleanup_port_checks

# run.sh copied beside stub phases and a stub lib.sh, so it runs its real
# traps without a stack. The signal arrives while db-setup.sh runs, and bash
# only handles it once that phase has returned: the run must stop there.
run_root="$(mktemp -d "${TMPDIR:-/tmp}/publira-e2e-libtest-run.XXXXXX")"
cleanup_run_checks() {
  rm -rf "${run_root}"
}
trap cleanup_run_checks EXIT
cp "${PUBLIRA_E2E_SCRIPTS_DIR}/run.sh" "${run_root}/run.sh"
cat > "${run_root}/lib.sh" << 'EOF'
PUBLIRA_E2E_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUBLIRA_E2E_DIR="${PUBLIRA_E2E_SCRIPTS_DIR}"
LOG_DIR="${PUBLIRA_E2E_SCRIPTS_DIR}"
COMPOSE_PROJECT_NAME=publira-e2e-libtest
ensure_run_dirs() { :; }
acquire_e2e_lock() { :; }
e2e_log() { printf '[e2e] %s\n' "$*"; }
e2e_err() { printf '[e2e] ERROR: %s\n' "$*" >&2; }
EOF
for phase in lib_test up db-setup start-apps wait-ready test down; do
  printf 'printf "%%s\\n" %s >> "$(dirname "$0")/phases"\n' "${phase}" > "${run_root}/${phase}.sh"
done
printf 'kill -TERM "${PPID}"\n' >> "${run_root}/db-setup.sh"

run_status=0
bash "${run_root}/run.sh" > "${run_root}/out" 2>&1 || run_status=$?
run_phases="$(paste -sd ' ' "${run_root}/phases")"
if [[ "${run_status}" -eq 143 && "${run_phases}" == "lib_test up db-setup down" ]]; then
  pass "a signalled run tears the stack down once and starts no further phase"
else
  fail "signalled run exited ${run_status} after phases: ${run_phases}; $(cat "${run_root}/out")"
fi

trap - EXIT
cleanup_run_checks

if ((failures > 0)); then
  printf '[e2e] ERROR: lib_test failed (%s)\n' "${failures}" >&2
  exit 1
fi

printf '[e2e] lib_test passed\n'
