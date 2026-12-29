# Development-environment bootstrap check

This check verifies the full path from setup in a clean environment through starting every development service, using the real development commands: `pnpm run setup` and `pnpm dev:all`.

## Why it is needed

`pnpm preflight` cannot see a Compose or development-environment regression, and Playwright E2E ([`../README.md`](../README.md)) uses its own `e2e/compose.yaml` stack rather than the development definition. Nothing else exercises the file a developer actually starts from.

This check therefore starts the repository-root **`compose.yaml` itself** — the same file the Dev Container builds on — under a dedicated project name, and reproduces the experience of beginning development with empty volumes.

## Prerequisites

- Docker with Compose v2 that supports `!override`
- Node.js, pnpm, Go, what [building the image processing service](../../crates/image-processor/README.md#building-and-testing) needs, `psql`, and the AWS CLI for the S3 bucket. Run `pnpm install --frozen-lockfile` from the repository root to install migrate and wait4x before starting the check.
- The following ports must be free:

| Use | Port | Notes |
| --- | --- | --- |
| Bootstrap Postgres | `5434` | Change with `PUBLIRA_BOOTSTRAP_POSTGRES_PORT`. |
| Bootstrap Redis | `6381` | Change with `PUBLIRA_BOOTSTRAP_REDIS_PORT`. |
| Bootstrap RustFS (S3) | `9002` | Change with `PUBLIRA_BOOTSTRAP_RUSTFS_PORT`. |
| All services from `pnpm dev:all` | `3000` `4000` `4100` `8000` `8090` | The check runs `pnpm dev:all` on its default ports, so these are not overridden here. |

The data-store ports differ from Playwright E2E (`5433` / `6380` / `9003`), so both can run together. Phase 4 starts `pnpm dev:all` on its default ports, however, so it cannot run while another development `pnpm dev:all` is listening on them; the check detects the collision before startup.

## Run

```bash
pnpm e2e:bootstrap
```

It always tears down the `pnpm dev:all` process group, compose project, and volumes after success, failure, or interruption.

### Individual commands

| Command | Purpose |
| --- | --- |
| `pnpm test:bootstrap:lib` | Check the stop phase 3 waits on, with `compose` stubbed (no Docker). |
| `pnpm up:bootstrap` | Phase 1: start `db`, `redis`, and `rustfs` with empty volumes. |
| `pnpm setup:bootstrap` | Phase 2: run `pnpm run setup` and verify migration / seed. |
| `pnpm restart:db:bootstrap` | Phase 3: verify persistence after restarting DB and RustFS. |
| `pnpm start:dev:bootstrap` | Phase 4a: start `pnpm dev:all` in the background. |
| `pnpm wait:dev:bootstrap` | Phase 4b: wait for every health probe with wait4x. |
| `pnpm stop:dev:bootstrap` | Stop the `pnpm dev:all` process group. |
| `pnpm down:bootstrap` | Tear down (`dev-down` and compose removal). |

To preserve a local development `pnpm dev:all`, run `PUBLIRA_BOOTSTRAP_SKIP_DEV=1 pnpm e2e:bootstrap` for phases 1–3 only. CI does not use this option.

`db` runs the image the root `compose.yaml` pins. To run the check on another PostgreSQL major, name its image in `PUBLIRA_TEST_POSTGRES_IMAGE`, as `PUBLIRA_TEST_POSTGRES_IMAGE=postgres:19-alpine pnpm e2e:bootstrap`; `scripts/lib.sh` then lays `compose.postgres.yaml` over the other two files. The variable is not read by `compose.override.yaml`, so a run without it exercises the root file's image as it is.

## What it verifies

| Phase | Action | Assertions |
| --- | --- | --- |
| 1 | Start `db`, `redis`, and `rustfs` in dedicated project `publira-bootstrap`. | `publira-bootstrap_postgres-data` mounts at `/var/lib/postgresql`; `data_directory` is below it (for PG 18, `/var/lib/postgresql/18/docker`, and for PG 19, `/var/lib/postgresql/19/docker`); `PG_VERSION` exists; `schema_migrations` does not yet exist; teardown removes the Postgres and RustFS volumes. |
| 2 | Run `pnpm run setup` (or `pnpm install:server` + `pnpm setup:db` + `pnpm seed:storage` without Flutter). | `schema_migrations` is current and clean; seed tenant `localhost` exists; main tables are non-empty; a second `PUBLIRA_DB_SEED=dev pnpm seed:db` leaves counts unchanged; a second `pnpm seed:storage` succeeds, proving the bucket and the images it names are both idempotent. |
| 3 | `compose stop db rustfs`, wait until neither is up any more, then `compose up --wait db rustfs`. | Data directory, migration state, and all seed counts match before restart; a sentinel object and its contents remain in the bucket before rerunning the storage seed; subsequent `pnpm setup:db` and `pnpm seed:storage` stay clean. |
| 4 | Run `pnpm dev:all`. | The three Next.js apps return 200 from `/livez` and `/readyz`, and `publira server` and the image processing service from `/readyz`; all 5 ports listen; the bootstrap Redis has application connections. |

`scripts/lib.sh` exports `PUBLIRA_DB_URL`, `PUBLIRA_*_DB_URL`, `PUBLIRA_REDIS_URL` and `PNCH_REDIS_URL`, `PUBLIRA_S3_*`, `AWS_*`, `PUBLIRA_AUTH_SECRET`, `PUBLIRA_AUTH_JWT_SECRET`, `PUBLIRA_WEB_SERVICE_TOKEN`, and `PUBLIRA_PLATFORM_SERVICE_TOKEN` so `pnpm dev:all` uses the bootstrap stack. Storage uses Dev-Container path style, with `PUBLIRA_S3_ENDPOINT` fixed to bootstrap RustFS at `http://127.0.0.1:${PUBLIRA_BOOTSTRAP_RUSTFS_PORT}`. API targets keep their usual localhost ports.

## Layout

```text
e2e/bootstrap/
├── compose.override.yaml   # Overlay for the root compose.yaml (published ports + DB healthcheck)
├── compose.postgres.yaml   # Overlay that runs db on PUBLIRA_TEST_POSTGRES_IMAGE, when that is set
└── scripts/
    ├── lib.sh              # Paths, URLs, probes, and assertion helpers
    ├── lib_test.sh         # Checks for the stop phase 3 waits on (no Docker)
    ├── run.sh              # Phases 1–4, always teardown, and failure-log collection
    ├── up.sh / setup.sh / restart-db.sh
    ├── dev-up.sh / dev-wait.sh / dev-down.sh
    └── down.sh
```

## Failure triage

The failing `[bootstrap] ERROR: …` message identifies the phase.

1. **phase 1** — a message about a port or a leftover volume names what to free or remove. For any other, check that the `db` image and volume in the root `compose.yaml` still agree: `publira-bootstrap_postgres-data` mounts at `/var/lib/postgresql`, `data_directory` lies below that mount (`/var/lib/postgresql/18/docker` for PostgreSQL 18), and `PG_VERSION` exists in it. Data outside the mount is lost when the container is recreated.
2. **phase 2** — investigate migrations or seeds in `db/migrations/` and `db/seeds/` ([`../../db/AGENTS.md`](../../db/AGENTS.md)).
3. **phase 3** — data did not persist to the volume. Check the DB mount / `data_directory` relationship, or the `rustfs-data` volume and sentinel object.
4. **phase 4** — inspect the named service in `readiness failed: <name>` and `.run/logs/dev-all.log`.

Teardown leaves `.run/logs/dev-all.log` whenever phase 4 ran, and writes `compose-ps.log` / `compose.log` on failure. `compose-ps.log` covers every service the project created, stopped ones included, so a failure caused by a service that exited names the state it was in.

## CI

Job: **Test / Bootstrap** (`.github/workflows/ci.yml`), run once on each PostgreSQL major as `Test / Bootstrap (PostgreSQL 18)` and `Test / Bootstrap (PostgreSQL 19)`

- Path filter: `compose.yaml`, `db/**`, `e2e/bootstrap/**`, `apps/**`, `packages/**`, `server/**`, `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `crates/**`, `package.json`, lockfiles, and related paths. Because `pnpm dev:all` starts every application and server, any of these sources can break it. `.devcontainer/**` is not among them: the check reads the root `compose.yaml`, and CI runs `pnpm run setup` / `pnpm dev:all` on the runner rather than inside the Dev Container.
- It also runs nightly (`schedule`) because `compose.yaml` changes are rare in ordinary PRs.
- Failure artifact: `bootstrap-artifacts-postgres-<major>` (`.run/logs/`).

See [the workflow overview](../../.github/workflows/README.md) for all CI jobs.

## Out of scope

- Major-version upgrades of existing database data
- Individual UI scenarios ([`../README.md`](../README.md))
- Traefik routing verification ([`../routing/README.md`](../routing/README.md))
