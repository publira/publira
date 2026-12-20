---
name: dev-env-profile
description: Prepare or verify an isolated local development profile before implementation or runtime verification in a Git worktree. Use when starting or resuming development outside the shared default environment; do not use for E2E stacks.
---

# Dev Env Profile

Use the worktree's selected profile as the local development boundary. It isolates the PostgreSQL database, Valkey logical database, RustFS bucket, service ports, and browser Cookie names from other worktrees. Do not substitute the shared development defaults for an unselected profile.

Before editing application code or starting a runtime server in a worktree:

1. Run `pnpm show:dev-env`. If a profile is selected, confirm that its displayed name and worktree are the intended target.
2. If no profile is selected, create one with a short identifier that describes the worktree, using `PUBLIRA_DEV_ENV_PROFILE=<identifier> pnpm create:dev-env`. This records the selection in the ignored `.publira-dev-env` file; never copy another worktree's selection. The profile also records the PostgreSQL, Valkey, and RustFS hosts from `PUBLIRA_DB_URL`, `PUBLIRA_REDIS_URL`, and `PUBLIRA_S3_ENDPOINT` as exported at that moment, falling back to the Compose service names. Inside the Dev Container nothing needs to be exported; on the host, export the loopback values from the README section on running `pnpm run setup` / `pnpm dev:all` on the host before creating the profile.
3. Run `pnpm init:dev-env` before a task that needs data or object storage. It is idempotent and prepares only the selected profile's database and bucket.

For a complete local stack, use `pnpm start:dev-env`; it prints the profile-specific URLs and writes process logs under `~/.publira/dev-env/runs/<profile>/`. Those URLs are the profile's edge, a Traefik container Docker runs in front of its processes, and they are the only addresses that serve images: `/images…` belongs to `publira server` rather than to any app, so a page opened on the port an app listens on itself renders every eye-catch and logo as a broken image. That is about a browser, which asks for `/images…` on the origin of the page it is reading. A client that addresses `publira server` itself keeps addressing its port: the Flutter app does, and names the tenant in `X-Forwarded-Host`, which the edge would overwrite with the host name it was reached on. Use `pnpm stop:dev-env` when finished; it takes the edge down with the processes. For a single app or command, use `eval "$(pnpm --silent export:dev-env)"` in that shell before the normal command so it receives the same profile-scoped URLs and credentials.

A profile written before a change to what a profile holds is refused by every command that loads it, with a message naming its file, and recreating it with `pnpm destroy:dev-env`, `pnpm create:dev-env`, and `pnpm init:dev-env` is the answer. That destroy is still the user's to ask for: report the refusal and what replacing the profile takes rather than running it. Never run `pnpm destroy:dev-env` merely to make a profile reusable. It destroys that profile's database, Valkey DB, and bucket after confirmation, refuses profiles selected by any worktree, and must be requested explicitly by the user. It must never be used for the shared default development environment or an E2E profile.

When diagnosing an unexpected connection, run `pnpm show:dev-env` and inspect the profile's URL, slot, and bucket before changing code. Keep `PNCH_CACHE_APP` as the per-application cache namespace; the Redis logical database is the worktree boundary.
