# Container images

Reference for the container images built from `infra/docker/`: which Dockerfile builds what, how to build and verify them, the `Docker / <target>` jobs that build them in CI, and what to do when a build fails. The conventions a change here follows — which image a new service goes into, how a Dockerfile is written, and what a new target is registered in — are in [`AGENTS.md`](./AGENTS.md). The full CI, including host CI (job layout, path filters, and triage): [`.github/workflows/README.md`](../../.github/workflows/README.md)

## Layout

Each Dockerfile builds one runtime role, and build `ARG`s select the target. The build context is always the **repository root** (`.`).

| Path | Builds | Build ARGs |
| --- | --- | --- |
| [`web/Dockerfile`](./web/Dockerfile) | Next.js apps in `apps/*`, through `turbo prune` and standalone output: package `@publira/${APP_NAME}`, path `apps/${APP_NAME}` | `APP_NAME` (for example, `web-admin`); `PORT` (default: `3000`) |
| [`server/Dockerfile`](./server/Dockerfile) | `server/cmd/publira` as `/app/publira`, the binary behind `publira server` (the API and image delivery) and `publira worker`; the container argument picks the process (`server`, the default, or `worker`) | `VERSION` (optional); `PREVIOUS_RELEASE` (optional), the release before `VERSION`, from which the server answers the oldest app release it serves |
| [`publiractl/Dockerfile`](./publiractl/Dockerfile) | `server/cmd/publiractl` as `/app/publiractl`, the command that operates an install: `db migrate` over the `db/migrations` it carries, `db roles` over the `db/seeds/baseline` it carries, `db reseal`, which seals every stored secret again with the primary encryption key, every maintenance job an operator runs by hand (the worker schedules them as well), the `policy` and `retention` commands that change the platform policy and the retention defaults, the `smtp` commands that save and test the platform's SMTP settings, the `storage` commands that save and test the platform's object store, the `tenant` commands that create and manage a tenant, and the `webpush` commands that turn on Web Push; the command is the container arguments (`db migrate`, `db roles`, `job <kind>`) | none |
| [`node/Dockerfile`](./node/Dockerfile) | Long-running Node.js services that are not Next.js: the workspace package in the directory `${APP_PATH}`, entry `dist/index.mjs`. It also builds the [emulators](../../emulators/README.md) of the E2E stack, which no release publishes | `APP_PATH` (for example, `apps/email-renderer` or `emulators/stripe`); `PORT` (default: `8080`) |
| [`image-processor/Dockerfile`](./image-processor/Dockerfile) | `publira-image-processor` of [`crates/image-processor/`](../../crates/image-processor/README.md#the-service) as `/app/publira-image-processor`, the image processing service, with its native codecs linked in and the notices of their licenses in `/app/licenses` | none |
| [`opensearch/Dockerfile`](./opensearch/Dockerfile) | OpenSearch with the `analysis-kuromoji`, `analysis-icu`, `analysis-nori`, and `analysis-smartcn` plugins, run by the `search` profile of the root `compose.yaml` and of `e2e/compose.yaml`, and by the Go integration tests | none |
| [`elasticsearch/Dockerfile`](./elasticsearch/Dockerfile) | Elasticsearch as its official image ships it, with no plugin, run by the Go integration tests | none |
| [`build.sh`](./build.sh) | Shared image build script behind the root package's `build:docker:*` commands | — |

A deployment runs the long-running images and nothing on a timer: the worker (the server image with `worker` as its container argument) schedules every recurring job, the maintenance jobs included. The publiractl image is what a deployment runs once per release to apply the migrations and the role grants it carries (`db migrate`, then `db roles`), and what an operator runs one of those jobs with by hand — a backfill of a named date, a recovery, a dry-run purge — so it is not something a deployment has to schedule.

The OpenSearch and Elasticsearch images are not deployment images: a deployment brings its own engine, which needs no plugin for the default text analysis. The OpenSearch image is built by `docker compose --profile search` and by the `Test / E2E Search` job, and both are built by the `search` share of the `Test / Go` job and, when it is not handed one, by the Go integration tests themselves (`PUBLIRA_TEST_OPENSEARCH_IMAGE` and `PUBLIRA_TEST_ELASTICSEARCH_IMAGE` in [`server/README.md`](../../server/README.md#tests)). Neither has a `pnpm build:docker:*` target or a row in the Docker matrix.

## Build conventions

### Context and `-f`

```bash
# Always run this from the repository root.
docker build -f infra/docker/<role>/Dockerfile --build-arg ... -t publira/<name>:local .
```

- The context is the root (`.`); do not use `apps/web-admin` or `server` as the context.
- The root [`.dockerignore`](../../.dockerignore) narrows the context.

### Examples

```bash
# Web
docker build -f infra/docker/web/Dockerfile \
  --build-arg APP_NAME=web-admin --build-arg PORT=4000 \
  -t publira/web-admin:local .

docker build -f infra/docker/web/Dockerfile \
  --build-arg APP_NAME=web-storefront --build-arg PORT=3000 \
  -t publira/web-storefront:local .

docker build -f infra/docker/web/Dockerfile \
  --build-arg APP_NAME=web-platform --build-arg PORT=4100 \
  -t publira/web-platform:local .

# Server (one image; the container argument picks the process)
docker build -f infra/docker/server/Dockerfile \
  -t publira/publira:local .

docker run --rm publira/publira:local          # publira server
docker run --rm publira/publira:local worker   # publira worker

# publiractl (the migrations, the roles, and all jobs share one image; choose the command with container arguments)
docker build -f infra/docker/publiractl/Dockerfile \
  -t publira/publiractl:local .

docker run --rm -e PUBLIRA_DB_URL publira/publiractl:local db migrate
docker run --rm -e PUBLIRA_DB_URL -v "$PWD/secrets:/run/secrets:ro" publira/publiractl:local db roles \
  --public-password-file /run/secrets/public --admin-password-file /run/secrets/admin \
  --platform-password-file /run/secrets/platform --outbox-password-file /run/secrets/outbox \
  --ticker-password-file /run/secrets/ticker --content-stats-password-file /run/secrets/content-stats
docker run --rm publira/publiractl:local job purge-content-events

# Node
docker build -f infra/docker/node/Dockerfile \
  --build-arg APP_PATH=apps/email-renderer --build-arg PORT=8080 \
  -t publira/email-renderer:local .

# Image processing service
docker build -f infra/docker/image-processor/Dockerfile \
  -t publira/image-processor:local .
```

### Base images

| Stage | Image |
| --- | --- |
| Build | Debian 13 (trixie) image with the full toolchain (`node:*-trixie-slim` / `golang:*-trixie` / `rust:*-trixie`) |
| Runtime | distroless on Debian 13 (Web / Node: `nodejs*-debian13:nonroot`; server / publiractl: `static-debian13:nonroot`; image-processor: `cc-debian13:nonroot`) |

Every base image is pinned by digest under a tag that names its full version and OS release, and Renovate keeps both current.

### Image tags

- **Local builds** are tagged `publira/<service-name>:local`, as in the examples above and in what `pnpm build:docker:*` builds. Deployment defines registry policy separately.
- **Published images** are `ghcr.io/publira/<service-name>:<version>`, the release's Git tag without its `v`, pushed for every release by [`release-images.yml`](../../.github/workflows/release-images.yml) (see [Release images](../../.github/workflows/README.md#release-images)).

### Main runtime environment variables (reference)

- Web: `PORT`, `HOSTNAME` (an image default is present), `KEEP_ALIVE_TIMEOUT` (default: `125000`; the milliseconds an idle connection stays open, which has to be longer than the edge keeps one for reuse, so an edge that keeps one for more than 120 seconds needs a larger value), **`PUBLIRA_AUTH_SECRET` (required; at least 32 bytes; leaving it unset makes session-Cookie encryption and decryption throw)**, **`PUBLIRA_WEB_SERVICE_TOKEN` for web-admin and `PUBLIRA_PLATFORM_SERVICE_TOKEN` for web-platform (required; the server's value of the same name; without it, the app refuses to start)**, and the [`@publira/next-cache-handlers`](https://www.npmjs.com/package/@publira/next-cache-handlers) variables: `PNCH_REDIS_URL` (the server's `PUBLIRA_REDIS_URL` value) and `PNCH_CACHE_APP` (defaults to `APP_NAME` at build time), `PUBLIRA_REDIS_URL` for web-storefront (the server's value; the search page's rate limit counters, kept in each process alone without it), and `PUBLIRA_REVALIDATE_TOKEN` (the server's value)
- Server: **`PUBLIRA_AUTH_JWT_SECRET`** (at least 32 bytes, required for `server` and for any `worker` hosting the `outbox` queue. Give both the same value), and the `PUBLIRA_*_DB_URL` of the roles each process connects as. The binary configures its listeners; the `EXPOSE` lines are documentation metadata.
- Node: `PORT` (default: 8080) and, for the email renderer, `PUBLIRA_EMAIL_RENDERER_HOST` (default: `0.0.0.0`). The email renderer has no external dependencies, so it requires no other variables.
- Image processor: none is required. [`crates/image-processor/README.md`](../../crates/image-processor/README.md#environment-variables) lists what it reads; it listens on `8090` by default.

See each service's README and Dockerfile comments for details.

## Responsibilities: Docker builds, local development, and CI

| Path | Purpose | Canonical command |
| --- | --- | --- |
| **Production image build** | Build and verify deployment images | `pnpm build:docker:*` (runs `docker build -f infra/docker/...` with the root context) |
| **Local development** | Hot-reload development | Dev Container plus `pnpm dev:all` / `pnpm dev:server`, and so on (do not use production Dockerfiles) |
| **CI (images)** | Run `Docker / <target>` after detecting changes | [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), using the same local `pnpm build:docker:*` commands |
| **Release images** | Push every deployment image of a tagged release to `ghcr.io/publira` | [`.github/workflows/release-images.yml`](../../.github/workflows/release-images.yml), with the arguments `pnpm verify:docker:full` passes |

Production images and the Dev Container serve different purposes. A successful image build does not replace `pnpm dev:all`, and the reverse is also true. For the complete CI picture, including host CI (`Check` / `Test / *` / `Build` / `Summary`), see [`.github/workflows/README.md`](../../.github/workflows/README.md).

## Local verification

Run from the repository root with pnpm, Docker Engine, and Buildx available. The web and Node build and smoke scripts read the app name from `PUBLIRA_DOCKER_APP` and the container port from `PUBLIRA_DOCKER_PORT`. The default port is `3000` for web and `8080` for Node. The server and publiractl builds read `PUBLIRA_DOCKER_VERSION`, which defaults to `dev`.

### Representative images (routine verification)

The primary build paths for Issues and CI are the following representatives, one for each role:

```bash
# All at once (web-storefront / publira / publiractl / email-renderer / image-processor)
pnpm verify:docker

# Or individually
PUBLIRA_DOCKER_APP=web-storefront PUBLIRA_DOCKER_PORT=3000 pnpm build:docker:web
pnpm build:docker:server
pnpm build:docker:publiractl
PUBLIRA_DOCKER_APP=email-renderer PUBLIRA_DOCKER_PORT=8080 pnpm build:docker:node
pnpm build:docker:image-processor
```

Runtime smoke tests for distroless images without external dependencies:

```bash
PUBLIRA_DOCKER_APP=web-storefront PUBLIRA_DOCKER_PORT=3000 pnpm smoke:docker:web
PUBLIRA_DOCKER_APP=email-renderer PUBLIRA_DOCKER_PORT=8080 pnpm smoke:docker:node
pnpm smoke:docker:image-processor
```

`smoke:web` checks that the image carries no `sharp` or `@img/*` package, that `/livez` answers, that `/_next/image` answers 404, and that an idle connection is kept for longer than 120 seconds; `smoke:node` checks the response bodies of both `/livez` and `/readyz`; `smoke:image-processor` has the service convert a JPEG to WebP and to AVIF, and checks that its own healthcheck passes and that the image carries its license notices. `smoke:publiractl` brings up its own PostgreSQL, on the image `PUBLIRA_TEST_POSTGRES_IMAGE` names when that is set, such as `postgres:19-alpine` for the other major a release is tested against. The server image needs the database and object storage as well, so its runtime check is `pnpm smoke:deploy` (see [`infra/deploy/README.md`](../deploy/README.md)), which runs every image together and has image delivery resize an image without the image processing service and through it.

### All images (before release or after large Dockerfile changes)

```bash
pnpm verify:docker:full
```

This builds every target shown in the README examples in sequence.

### Raw `docker build` (for debugging)

The following command builds the same storefront image as `PUBLIRA_DOCKER_APP=web-storefront PUBLIRA_DOCKER_PORT=3000 pnpm build:docker:web`.

```bash
docker build -f infra/docker/web/Dockerfile \
  --build-arg APP_NAME=web-storefront --build-arg PORT=3000 \
  -t publira/web-storefront:local .
```

## Docker CI jobs

This section covers only the `Docker / <target>` jobs. For path filters and execution strategy across all host CI jobs (`Check` / `Test / Go` / `Test / TypeScript` / `Test / DB Migrations` / `Test / Mobile` / `Test / Mobile E2E` / `Test / E2E` / `Build` / `Summary`), see [`.github/workflows/README.md`](../../.github/workflows/README.md).

Why a pull request builds only the representatives of the roles it touches: [`AGENTS.md`](./AGENTS.md#docker-ci-change-detection-plus-nightly-full-builds).

### Triggers

| Trigger | Mode | Build target |
| --- | --- | --- |
| `pull_request` / `push` (main) with related paths | **verify** | Representatives of changed roles only (table below) |
| Dockerfile, `infra/docker/build.sh`, root `package.json`, `.dockerignore`, or `ci.yml` changes | **full** | Every target |
| `schedule` (daily at 03:00 UTC) | **full** | Every target (host CI is skipped) |
| `workflow_dispatch` | verify or full | Manual selection via the `docker_mode` input |

### Role mapping for change detection

| Role | Representative target | Watched paths (summary) |
| --- | --- | --- |
| web | `web-storefront` | `apps/**`, `packages/**` except `packages/emulator-shared/**` and `packages/scripts-shared/**`, `locales/**`, lockfile / turbo, `infra/docker/web/**` |
| server | `publira` | `server/**`, `infra/docker/server/**` |
| publiractl | `publiractl` | `server/**`, `infra/docker/publiractl/**` |
| node | `email-renderer` | `apps/email-renderer/**`, `packages/**` except `packages/emulator-shared/**` and `packages/scripts-shared/**`, `locales/**`, lockfile / turbo, `infra/docker/node/**` |
| image-processor | `image-processor`, on amd64 and on arm64 | `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `crates/**`, `proto/publira/image/**`, `LICENSE`, `infra/docker/image-processor/**` |

The image-processor job runs on a runner of each architecture, because the codecs it compiles have assembly of their own for each. Every other job runs on amd64.

Changes under `server/**` build the server and publiractl representatives because they share modules. `locales/**` is used by web and node because `@publira/i18n/catalog` and `@publira/email-templates` bundle repository-root message catalogs through relative imports. A change to test files alone (`*_test.go`, `*.test.ts`, `*.test.tsx`) builds no image.

Implementation: the `docker` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). Job planning: [`scripts/ci-plan-jobs.sh`](../../scripts/ci-plan-jobs.sh), which turns path-filter results into the Docker matrix. The local commands are the same: `pnpm build:docker:web|server|publiractl|node|image-processor` (each but the server then runs its `pnpm smoke:docker:*`).

Like other jobs, `Docker / <target>` can be skipped by its path filter. The only required check in the branch ruleset is the final aggregation job **`Summary`** (shown as `CI / Summary` in the UI); skipped intermediate jobs count as success.

## Build-failure triage

Use these steps when a `Docker / <target>` job or local `pnpm build:docker:*` fails. For host-CI jobs (`Check` / `Test / *` / `Build`), see [the CI README's failure triage](../../.github/workflows/README.md#failure-triage).

1. **Identify the failing stage**
   - Image build: Dockerfile path, context, base image, or the build inside the container
   - Smoke only (`/livez` / `/readyz`): entrypoint path, `PORT`, or placement of standalone output or `dist/` (the image build succeeded)
2. **Reproduce with the same local command**

   Run the `pnpm build:docker:…` line from the CI log as-is.

   ```bash
   PUBLIRA_DOCKER_APP=web-storefront PUBLIRA_DOCKER_PORT=3000 pnpm build:docker:web
   # Or run all representatives.
   pnpm verify:docker
   ```

3. **Narrow it down by layer**

   | Symptom | Likely cause |
   | --- | --- |
   | `ERROR: APP_NAME is required`, `ERROR: APP_PATH must name a package's directory` | A missing build argument, or a path no package is at |
   | context / file not found | Running outside the root, or an overly broad `.dockerignore` exclusion |
   | `turbo prune` / `pnpm install` failure | Lockfile inconsistency, workspace name, or incorrect `APP_NAME` or `APP_PATH` |
   | `pnpm turbo run build` failure | An application build error; first run `pnpm build --filter @publira/<app>` on the host |
   | `go build` failure | A `server/` compile error; first run `pnpm build:server` |
   | `licenses.sh`: `carries no license file` | A new crate was published without its license file and names a license the Rust toolchain has no text of; replace the crate, or have the script write its notice |
   | Base pull failure / digest | Registry, digest update, or a missed Renovate PR |
   | Web smoke (`/livez`) only | Entrypoint path, `PORT`, or standalone output (the image build succeeded) |
   | Node smoke: `Cannot find package` | A runtime dependency is in `devDependencies` / `peerDependencies`, not `dependencies`, so `pnpm install --prod` omits it |
   | Web / Node cannot resolve `locales/*.json` | `turbo prune` does not include root `locales/`; explicitly `COPY` it in the builder stage |

4. **When only CI fails**
   - Runner architecture / Buildx differences from local (Go must not pin `TARGETOS` / `TARGETARCH` defaults)
   - A dirty cache: use `docker builder prune` locally or rerun CI
   - Concern about a missed path-filter match: run Docker `full` through `workflow_dispatch`, or inspect the nightly result
5. **After a fix**
   - Confirm the representative images with `pnpm verify:docker` before updating the PR.
