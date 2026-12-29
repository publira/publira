# Contributing to Publira

This page answers three questions for a first-time contributor: what to install, how to check a change, and what a mergeable pull request looks like. It names each rule in a sentence and links to the document that holds it, so there is one copy of every rule to maintain. How to run the product itself is in the operator documentation under [`docs/en/`](docs/en/1-getting-started.md).

## Repository layout

```text
.
├── apps/               # [Node.js] Web apps (Turborepo)
│   ├── web-storefront/       # Tenant-facing site (catalog / auth / my page)
│   ├── web-admin/      # Submission and management console for publishers and editors
│   ├── web-platform/   # Cross-tenant operations console for platform operators
│   └── email-renderer/ # Node service that renders React Email over ConnectRPC
├── packages/           # [Node.js] Shared UI and utilities
├── e2e/                # [Playwright] Cross-app E2E foundation
├── server/             # [Go] Backend system (single module)
│   ├── cmd/
│   │   ├── publira/          # The long-lived processes (`publira server` serves the API and image delivery, `publira worker` runs the Outbox drain and every scheduled job)
│   │   └── publiractl/       # The command that operates an install, from its database to its tenants
│   └── internal/
│       ├── db/gen/     # sqlc generated code (DB/Go)
│       └── proto/gen/  # buf generated code (Go)
├── crates/             # [Rust] Image conversion through native codecs, and the service that answers it over ConnectRPC
├── infra/
│   ├── deploy/         # What an install is made of, and the Compose file that runs one on a single host
│   ├── docker/         # Production Dockerfiles (per role, built from the repository root)
│   └── proxy/          # Edge routing, written for Traefik, nginx, and Caddy
├── mobile/             # [Flutter] Mobile app (iOS/Android)
├── proto/              # Protocol Buffers schema definitions
├── locales/            # Shared UI messages (JSON, read by Go / Web / Flutter alike)
├── assets/             # Vector sources for the JPEGs the repository commits, and where each renders to
├── docs/               # User documentation the website publishes, one directory per locale
├── scripts/            # Repository checks, code generators, and development tooling
├── skills/             # Agent skills this repository owns
└── db/                 # PostgreSQL migrations and queries
```

Each area carries its own documentation: the `README.md` of a directory is the reference for what it holds and how to run it, and an `AGENTS.md` states the conventions a change there must follow. There is no central index of them; [Where the conventions live](#where-the-conventions-live) says how to find the ones that apply to a change.

## Ways to contribute

Report a suspected vulnerability privately, never in a public Issue, whichever repository it is in. The [security policy](https://github.com/publira/.github/blob/main/SECURITY.md) says where to send the report and what to put in it.

- **Issues.** Open one on GitHub for a bug, a feature, or a task, in [the repository that maintains what it concerns](#where-to-open-an-issue). [What to put in an Issue](#what-to-put-in-an-issue) says what makes it useful.
- **Pull requests.** Every change to `main` arrives as a pull request from a branch, as described under [Commits and pull requests](#commits-and-pull-requests). For anything larger than a fix, open an Issue first so the approach can be agreed before the work is done.
- **Payment providers.** A payment provider whose specification and sandbox are public, such as PayPay or Paidy, is welcome here. One whose specification is given to merchants under contract only is not contributed here, because nobody without a contract could review it or keep it working; the operator who holds the contract implements it in their own fork. [Adding a payment provider](server/README.md#adding-a-payment-provider) in the server README says what to implement and how to record the notifications that keep it tested, in this repository or in a fork.
- **Discussion** happens on the Issue or the pull request itself. There is no separate forum or chat.

### Where to open an Issue

An Issue, and the pull request that resolves it, goes to the repository that holds what has to change:

| What it is about | Repository | How to contribute there |
| --- | --- | --- |
| Publira itself: a bug, a feature, or a code change in the storefront, the consoles, the mobile app, the server, or the deployment files, and the translations of its screens under [`locales/`](locales/) | [publira/publira](https://github.com/publira/publira/issues), this one | This guide |
| What a page of the documentation says, in any language: a wrong or missing step, a mistranslated passage, an outdated screenshot, or a new translation | [publira/publira](https://github.com/publira/publira/issues), under `docs/<locale>/` | [`docs/README.md`](docs/README.md), whose [Languages](docs/README.md#languages) section says how a translation follows its English page |
| How [www.publira.dev](https://www.publira.dev/) shows those pages, and the rest of that site: the rendering of a table or a code block, the navigation, the search, the language and version menus, and the site's own copy | [publira/website](https://github.com/publira/website/issues) | [Its README](https://github.com/publira/website#readme) |
| A library or a tool used on its own, such as the comic viewer in your own React app | Its own repository, such as [publira/comic-viewer](https://github.com/publira/comic-viewer/issues); [the organization's page](https://github.com/publira) lists them all | That repository's README |

A mistranslated instruction and a language menu that does not open can share a URL and still belong to different repositories: the words of the page, its title in the navigation included, are here, and everything drawn around them is in `publira/website`. When a defect shows up in a Publira install and you cannot tell whether a library causes it, open the Issue here.

### What to put in an Issue

Write the title and the body in English, whatever language the page or the screen is in, and quote the text on it exactly as it appears.

- **A bug** names the app or service and the release you ran, and gives the steps to reproduce it, what you expected, and what happened instead. Add the URL of the page when it happened in a browser.
- **A documentation problem** gives the page's URL, the passage, and what it should say. Name the language and the release you were reading, which the page's language and version menus show: `https://www.publira.dev/ja/docs/v0.10/getting-started` is the Japanese page for the 0.10 releases, and a URL with no version in it shows the newest release.
- **A feature** starts from the problem: who runs into it, and what they cannot do today.

## Development environment

### Dev Container (the supported path)

The repository ships a Dev Container under [`.devcontainer/`](.devcontainer/devcontainer.json) with the SDKs and system dependencies preinstalled, so a contributor who uses it installs only Docker and an editor that speaks the Dev Container protocol (VS Code with the Dev Containers extension, or the `devcontainer` CLI). The container image is `ghcr.io/publira/base-images/publira-dev`, built in the `publira/base-images` repository, and its `postCreateCommand` installs the workspace CLI tools with pnpm and runs `pnpm run setup` to initialize the database and the object storage bucket. The definition asks the host for four CPUs.

The dependency services — PostgreSQL, Valkey, RustFS, Mailpit, Jaeger, and a Traefik edge — start with the container. [Dependency services](#dependency-services) below explains how the container reaches them and which ports they are published on.

### Dependency services

The repository-root `compose.yaml` defines every dependency service — PostgreSQL, Valkey (Redis protocol), RustFS (S3-compatible storage), Mailpit, and Jaeger — and the Traefik edge in front of a host-side `pnpm dev:all`, and publishes each of them on `127.0.0.1`.

```bash
docker compose up -d
```

The Dev Container starts the same file. `dockerComposeFile` in `.devcontainer/devcontainer.json` is `["../compose.yaml", "compose.yaml"]`, and the second file is an overlay that adds the `app` container, points Traefik at it, and resets the published ports, because everything inside the container reaches these services by service name. That Traefik reads its routing from [`infra/proxy/traefik/dynamic/`](infra/proxy/README.md), the same contract every other environment runs. The values the overlay passes to the `app` container, and the ones to export on the host, are under [Environment variables on the host](#environment-variables-on-the-host).

| Service | Host port | Purpose |
| --- | --- | --- |
| `db` | `5432` | PostgreSQL |
| `redis` | `6379` | Valkey: the servers' `PUBLIRA_REDIS_URL` and the web apps' shared Next.js cache (`PNCH_REDIS_URL`). `docker compose exec redis redis-cli` looks inside |
| `rustfs` | `9000` / `9001` | S3 endpoint (path-style, bucket `publira`) / console UI at `http://localhost:9001/rustfs/console/` |
| `mailpit` | `1025` / `8025` | SMTP intake / web UI at `http://localhost:8025`, where the mail sent through the seeded SMTP settings arrives |
| `jaeger` | `4318` / `16686` | OTLP intake (http/protobuf) / query UI at `http://localhost:16686`. Traces are kept in memory, so a restart drops them |
| `traefik` | `3080` | The edge in front of `pnpm dev:all` |
| `opensearch` | `9200` | Catalog search engine (`search` profile only) |

Loopback only: none of these services authenticates a caller, so they are never published on every interface.

`opensearch` starts only when its profile is named, `docker compose --profile search up -d`; plain `docker compose up -d` and the Dev Container leave it off. Inside the Dev Container, `docker compose --profile search up -d opensearch` starts it on the container's own Docker daemon. [Catalog search](server/README.md#catalog-search) in the server README says how to make it the platform's engine.

The Compose project is `publira` (`name:` in `compose.yaml`), whichever directory the checkout sits in, so the containers and named volumes keep their names: `publira_postgres-data`, and in the Dev Container `publira_claude-data`, `publira_pnpm-store`, and the rest. Every checkout therefore shares one stack, which the [per-worktree `dev-env` profiles](#working-in-several-worktrees) are built on. A second checkout opened as a Dev Container of its own would replace the first one's `app` container; to give it a stack of its own, set `COMPOSE_PROJECT_NAME=<name>` in a `.env` at its root, which both `docker compose` and the Dev Containers CLI read ahead of `name:`.

Changing the project name orphans every volume. Nothing fails: the stack comes up under the new name with empty volumes, while the containers and volumes of the old name keep running and keep their data. List what an old name left behind with:

```bash
docker ps -a --filter label=com.docker.compose.project=<old name>
docker volume ls --filter label=com.docker.compose.project=<old name>
```

### On the host

Outside the Dev Container you install the toolchain yourself. Install the version each pin names: the pins are the ones CI runs, Renovate keeps them current, and this page deliberately does not repeat their values, so it never disagrees with them.

| Tool | Where the pin lives | Needed for |
| --- | --- | --- |
| Docker Engine with Compose v2 | Not pinned | The dependency services, the Testcontainers tests in `pnpm test:server`, E2E |
| [pnpm](https://pnpm.io/) | `devEngines.packageManager` in [`package.json`](package.json) | The web apps and shared packages. Any pnpm 11 or later on `PATH` switches to the pinned version on its own; pnpm 10 and earlier ignore the pin and run the workspace as themselves |
| Node.js | `devEngines.runtime` in [`package.json`](package.json) | Downloaded by pnpm on demand (`onFail: download`); nothing to install by hand |
| Go | `go-version` in [`.github/workflows/ci.yml`](.github/workflows/ci.yml); [`server/go.mod`](server/go.mod) states the minimum the module accepts | The Go backend |
| libvips (`libvips-dev` and `pkg-config`) | Not pinned; installed by the Go jobs in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Building and testing the Go backend, whose image delivery in `publira server` links libvips through Manael |
| Rust | [`rust-toolchain.toml`](rust-toolchain.toml), which rustup reads | `crates/`, whose image processing service `pnpm dev:all`, `pnpm start:dev-env`, and the E2E stacks build and start |
| `cmake`, `curl`, libclang, and, on x86-64, `nasm` | Not pinned | Building the native codecs of `crates/`, whose releases are pinned in [its README](crates/image-processor/README.md#native-libraries) |
| PostgreSQL client (`psql`) | Not pinned | `pnpm setup:db` (the seeds) and `pnpm console:db` |
| AWS CLI | Not pinned | `pnpm init:storage`, `pnpm seed:storage` |
| [Flutter](https://docs.flutter.dev/get-started/install) | `FLUTTER_VERSION`, and `FLUTTER_COMMIT` beside it, in [`.github/workflows/ci.yml`](.github/workflows/ci.yml); [`mobile/pubspec.yaml`](mobile/pubspec.yaml) states the Dart SDK constraint | The mobile app, and `pnpm generate`, which writes the app's API code with a Dart plugin; [`scripts/setup-flutter.sh`](scripts/setup-flutter.sh) installs the pinned SDK on a workstation as it does in CI |

The root [`package.json`](package.json) pins the CLI tools. From the repository root, run `pnpm install --frozen-lockfile`, then invoke the tools with `pnpm <command>`, for example `pnpm generate` or `pnpm sqlc diff`.

With the SDKs and system dependencies installed:

1. Start the dependency services with `docker compose up -d` from the repository root.
2. Export the variables under [Environment variables on the host](#environment-variables-on-the-host). The defaults name the Compose services, which resolve only inside the Dev Container.
3. Run `pnpm install --frozen-lockfile`, then `pnpm run setup`. Setup installs the Go dependencies, runs `flutter pub get`, applies the migrations and the seed, and fills the storage bucket with the images that seed's rows name. Without Flutter, run the pieces you need instead: `pnpm install:server`, `pnpm setup:db`, and `pnpm seed:storage`.
4. Run `pnpm dev:all` to start every server and web app (the first run compiles the native codecs of `crates/`, which takes a few minutes), or choose a script from `pnpm run`, and open them through the edge on `localhost:3080`. The server it starts converts the images it delivers through the [image processing service](crates/image-processor/README.md#the-service) started beside it; `pnpm dev:api` starts the server alone, which converts them itself unless `PUBLIRA_IMAGE_PROCESSOR_URL` names a service.

The local checks use `pnpm install --frozen-lockfile` and `pnpm install:server`, followed by the commands in [Verifying a change](#verifying-a-change).

`pnpm dev` starts the web apps through Turbo. `pnpm test` runs the workspace unit tests, while `pnpm test:all` also runs the Go suite, including Testcontainers. Run browser tests separately with `pnpm e2e`.

#### Environment variables on the host

`.devcontainer/compose.yaml` passes the `app` container the Compose services by name (`db:5432`, `redis:6379`, `http://rustfs:9000`), and the default `PUBLIRA_DB_URL` of `db/commands.sh` names `db:5432` too; those names resolve only inside the Compose network. Outside the Dev Container, point every variable at loopback instead. `turbo.jsonc` passes `PUBLIRA_*` and `PNCH_*` through, so exported values reach `pnpm dev:all` as is.

```bash
export PUBLIRA_DB_URL="postgres://postgres:password@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_PUBLIC_DB_URL="postgres://publira_public:publicpass@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_ADMIN_DB_URL="postgres://publira_admin:adminpass@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_PLATFORM_DB_URL="postgres://publira_platform:platformpass@127.0.0.1:5432/publira?sslmode=disable"
# publira worker: the outbox, the periodic jobs, and the statistics jobs
export PUBLIRA_WORKER_DB_URL="postgres://publira_outbox:outboxpass@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_TICKER_DB_URL="postgres://publira_ticker:tickerpass@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_CONTENT_STATS_DB_URL="postgres://publira_content_stats:contentstatspass@127.0.0.1:5432/publira?sslmode=disable"
export PUBLIRA_REDIS_URL="redis://127.0.0.1:6379"
# The same Redis for the web apps' @publira/next-cache-handlers
export PNCH_REDIS_URL="redis://127.0.0.1:6379"
export PUBLIRA_S3_ENDPOINT="http://127.0.0.1:9000"
export PUBLIRA_S3_BUCKET="publira"
export PUBLIRA_S3_FORCE_PATH_STYLE="true"
export AWS_REGION="us-east-1"
export AWS_ACCESS_KEY_ID="publira"
export AWS_SECRET_ACCESS_KEY="publirapass"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318"
export PUBLIRA_TRACING_ENABLED="true"
# Required, with no fallback: the web apps' session cookie key and the access token signing key.
export PUBLIRA_AUTH_SECRET="$(openssl rand -base64 32)"
export PUBLIRA_AUTH_JWT_SECRET="$(openssl rand -base64 32)"
# Required by the two consoles, which read through publira server with them,
# each with its own.
export PUBLIRA_WEB_SERVICE_TOKEN="$(openssl rand -base64 32)"
export PUBLIRA_PLATFORM_SERVICE_TOKEN="$(openssl rand -base64 32)"
# The server and the worker drop the web apps' cache tags at these addresses.
export PUBLIRA_REVALIDATE_TOKEN="$(openssl rand -hex 32)"
export PUBLIRA_WEB_STOREFRONT_INTERNAL_URL="http://127.0.0.1:3000"
export PUBLIRA_WEB_ADMIN_INTERNAL_URL="http://127.0.0.1:4000"
export PUBLIRA_WEB_PLATFORM_INTERNAL_URL="http://127.0.0.1:4100"
# Tenant links are built on the edge, which serves plain HTTP.
export PUBLIRA_TENANT_URL_SCHEME="http"
```

The role users come from `db/seeds/baseline` and their development passwords from `db/seeds/dev/000_role_passwords.sql`; every server reads only the variables named for the roles it connects as, so each of them has to be set. `PUBLIRA_DB_URL` is the migration tooling's connection — the database scripts and `publiractl db` connect with it — and the `publiractl job` subcommands are the only other readers, as a fallback. Inside the Dev Container, `.devcontainer/compose.yaml` and the default of `db/commands.sh` cover the same list. What the two keys protect is in [`@publira/web-session`](packages/web-session/README.md#environment-variables) for `PUBLIRA_AUTH_SECRET` and in [Authentication](server/README.md#authentication-jwt-access-tokens) in the server README for `PUBLIRA_AUTH_JWT_SECRET`. `PUBLIRA_WEB_SERVICE_TOKEN` is shared by `publira server` and web-admin, and `PUBLIRA_PLATFORM_SERVICE_TOKEN` by `publira server` and web-platform; each console refuses to start without its own. Without `PUBLIRA_REVALIDATE_TOKEN` everything starts, but the server and the worker drop no cache tags, so the web apps keep serving what they cached before an edit; with it, the server and the worker refuse to start unless at least one of the three `PUBLIRA_WEB_*_INTERNAL_URL` addresses is set, and those are the ports `pnpm dev:all` starts the apps on. The passwords and access keys above, and the keys and tokens `.devcontainer/compose.yaml` sets, are for the local stack alone; never carry them into a deployment.

Open the apps through the edge on `localhost:3080`, as in the Dev Container: `/images…` belongs to `publira server`, so only the edge serves an app and its images on one origin, and the development seed stores its tenant as `localhost:3080` and `admin.localhost:3080`, which an app on its own port does not answer to. The root `traefik` service reaches the host's processes as `host.docker.internal`, which Docker Desktop resolves itself and Docker Engine on Linux through the `host-gateway` mapping the service declares.

`db/seeds/dev` points the platform and tenant SMTP settings at `mailpit`, which resolves only inside the Compose network. Change the host to `127.0.0.1` in the console when you want to send mail from a host process.

### Working in several worktrees

When you work in several worktrees in parallel, pick a profile per worktree instead of sharing the default development environment. A profile separates the PostgreSQL database, the Valkey logical database, the RustFS bucket, the ports of every service, the cookie names, and the authentication and revalidation secrets. The plain `pnpm run setup` / `pnpm dev:all` keep using the shared environment as before. A profile records where PostgreSQL, Valkey, and RustFS are when it is created: the hosts named by `PUBLIRA_DB_URL`, `PUBLIRA_REDIS_URL`, and `PUBLIRA_S3_ENDPOINT` in the shell that runs `pnpm create:dev-env`, or the Compose service names when those are not exported. Inside the Dev Container nothing needs to be set. On the host, export the loopback variables under [Environment variables on the host](#environment-variables-on-the-host) first, as for the plain `pnpm run setup`.

```bash
# Once per new worktree (the identifier takes lowercase alphanumerics and -)
PUBLIRA_DEV_ENV_PROFILE=issue-1178 pnpm create:dev-env

# Database migration/seed and creation of the dedicated bucket. Safe to re-run.
pnpm init:dev-env

# Start publira server (the API and images), the worker, the image processing
# service it converts images through, email-renderer, and the three Next.js
# apps together, behind an edge of this profile's own
pnpm start:dev-env

# Show the URLs, the logs, and the assigned DB/Redis/bucket
pnpm show:dev-env

# When you are done. Data is kept.
pnpm stop:dev-env
```

All three apps of a profile answer on one address, the port the profile's own edge listens on: it is the tenant site, `admin.localhost` on the same port is the tenant console, and `platform.localhost` the platform console, the way `localhost:3080` works in the Dev Container. That edge is a Traefik container running the routing every environment runs ([`infra/proxy/README.md`](infra/proxy/README.md)) against the profile's ports, so `pnpm start:dev-env` needs Docker and `pnpm stop:dev-env` takes the container down with the processes. Reaching an app on the port it listens on itself skips the edge, and `/images…` belongs to `publira server` rather than to any app, so a page opened that way shows every eye-catch, logo, and episode page as a broken image.

Load the same environment variables first when starting a single app as well. Each app's `dev` honors `PORT`, so you do not have to resolve default port collisions by hand.

```bash
eval "$(pnpm --silent export:dev-env)"
pnpm dev --filter @publira/web-storefront
```

`pnpm list:dev-env` shows every profile and the worktree that selected it. Set `PUBLIRA_DEV_ENV_PROFILE` to name the profile when creating, selecting or destroying it. To discard one, run `PUBLIRA_DEV_ENV_PROFILE=<name> pnpm destroy:dev-env`. It checks that no worktree has the target selected and that it is stopped, then deletes only that profile's database, Redis DB, and bucket after you retype the name. It does not touch the shared development environment, E2E, or other profiles.

A profile records the shape it was written in, and a command that loads one refuses any other shape, naming the file and the commands that replace it. Profiles are not migrated: they hold nothing but local settings, and `PUBLIRA_DEV_ENV_PROFILE=<name> pnpm destroy:dev-env` followed by `pnpm create:dev-env` and `pnpm init:dev-env` rebuilds one from the current shape.

A profile's secrets and run logs are stored under `~/.publira/dev-env` by default. Override the location with `PUBLIRA_DEV_ENV_HOME` only when you need to. The scripts create and drop a profile's database as the `postgres` superuser of `compose.yaml` on the profile's PostgreSQL host; `PUBLIRA_DEV_ENV_POSTGRES_ADMIN_URL` replaces that connection for a server with other credentials. Both variables are read solely by the development environment scripts.

A new worktree has no `node_modules/`, so its first commit fails in the `oxfmt` job of the `pre-commit` [Git hook](#git-hooks) until `pnpm install --frozen-lockfile` and `pnpm install:server` have run there. A worktree Claude Code creates under `.claude/worktrees/` — with `claude --worktree <name>`, or when you ask Claude to work in a worktree — gets its dependencies from a hook in [`.claude/settings.json`](.claude/settings.json) when the session starts in it or Claude enters it. A worktree you add yourself with `git worktree add`, and one a Claude Code subagent runs in, still needs those commands by hand.

## Verifying a change

Run the commands that match the area you changed, from the repository root. They are the same commands CI runs, scoped to what your change can reach: the full server and E2E suites run in the pull request's CI.

| Area | Commands |
| --- | --- |
| `apps/`, `packages/`, `locales/`, the packages under `scripts/` | `pnpm preflight` (locale catalog, `proto:lint`, `docs:check`, `typecheck`, `check`, `reader-parity:check`, `test`), and `pnpm build --filter <app>` for every Next.js app the change reaches before you open the pull request for review: `pnpm preflight` never runs `next build` |
| `server/` | `pnpm lint:server`, `pnpm test:server:short`, and `go test` in `server/` on the packages that can see the change (database tests need Docker for Testcontainers), with the full `pnpm test:server` when the change crosses packages widely; `pnpm build:server` when `cmd/` changes |
| `crates/`, `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml` | `pnpm lint:image-processor` and `pnpm test:image-processor`; the first run compiles the native codecs, which takes a few minutes. A change to `crates/image-codec/fixtures/` also reaches `go test ./internal/imageserver/` in `server/`, and one to `Cargo.lock` `pnpm scan:cargo-licenses` |
| `proto/`, `db/migrations/`, `db/query/`, `sqlc.yaml`, `buf.gen.yaml` | `pnpm proto:lint` for `proto/`, `pnpm generate`, then `pnpm sqlc diff` must be clean, then the `server/` commands again; commit the regenerated output |
| `db/migrations/` | `pnpm reset:db`; the history is append-only once merged, so fix a mistake in a migration already on `main` with a new migration rather than by editing it |
| `mobile/` | `pnpm check:mobile` |
| Behaviour that spans the web apps and the API | The affected specs and projects, through `pnpm e2e <spec>` |
| `docs/`, and any `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, or skill under `skills/` | `pnpm docs:check`: the pages under `docs/<locale>/`, each translation against `docs/en/`, every link from them or between those files to a file and a heading, and the list of scenario seeds in `db/seeds/scenarios/README.md` |
| Everything | `pnpm check` formats and lints every file type oxfmt supports, Markdown included |

When a CI run is red, [`.github/workflows/README.md`](.github/workflows/README.md) lists which job checks what and the local command that reproduces each one.

## Commits and pull requests

- **Branch from `main`** and open a pull request against it. Nothing is pushed to `main` directly.
- **Commit subjects and pull request titles use [Conventional Commits](https://www.conventionalcommits.org/)**, in English: `type(scope): description`. The pull request title and body become the commit message on `main`, so both are read from `git log` long after the pull request is closed.
- **Fill in the pull request template** at [`.github/pull_request_template.md`](.github/pull_request_template.md). GitHub loads it into every new pull request; keep its headings.
- **Disclose a coding agent with an `Assisted-by` trailer, never a co-author trailer.** The rule follows the Linux kernel's [Coding assistants](https://docs.kernel.org/process/coding-assistants.html) policy: the trailer discloses the process, a co-author line would claim authorship an AI cannot hold. Pass it with `--trailer` so Git records a real trailer:

  ```bash
  git commit -m "feat(web-storefront): add episode access gate" \
    --trailer "Assisted-by: Claude Code:claude-opus-5"
  ```

- **Keep one Issue per pull request.** Link it with `Fixes #NNN` in the body so the merge closes it. When a change needs several pull requests, split the Issue rather than the fix.
- **Stack a change that spans the backend and the web apps.** The backend (`proto/`, `db/`, `server/`, and the code `pnpm generate` generates from them) goes in a pull request against `main`, the web apps (`apps/`, `packages/`) in a second one stacked on it, and each closes its own Issue. A web edit that only follows from the backend change and has no screen of its own — an audit-log label and its catalog entries, a new entry in a table the web apps keep, a new service on an `@publira/api-client` client, a type or a call site re-fitted to regenerated code — stays in the backend pull request instead; anything a user sees or operates as new, a screen, a form, a control, or a flow, is still the stacked layer. Stacks are managed with GitHub's [`gh stack`](https://github.com/github/gh-stack) extension, which needs installing, and `rerere` turned on so that a conflict resolved in one layer is replayed in the layer above:

  ```bash
  gh extension install github/gh-stack
  git config rerere.enabled true
  ```

### Git hooks

`pnpm install` installs [lefthook](https://lefthook.dev/)'s Git hooks, configured in [`lefthook.yml`](lefthook.yml), into every worktree of the clone:

- **`pre-commit`** formats the staged files with oxfmt and adds the result to the commit, and rejects staged Go files that `gofmt -l` reports.
- **`commit-msg`** checks the message with commitlint and [`@publira/commitlint-config`](https://github.com/publira/commitlint-config/tree/main/packages/commitlint-config#readme), whose README lists the rules. It rejects an AI coding agent in a co-author trailer, and a commit that a recognized agent makes without its `Assisted-by` trailer. A person's commit passes without one.

`commit-msg` cannot tell whether the trailer names the right model. In a Claude Code session, the `PreToolUse` hook in [`.claude/settings.json`](.claude/settings.json) denies a `git commit` that does not disclose the model in use; [`scripts/claude/claude-commit-trailer.ts`](scripts/claude/claude-commit-trailer.ts) states which commits it cannot see.

The hooks are a shortcut, not the gate: linting, type checks, and tests run only in the commands under [Verifying a change](#verifying-a-change) and in CI. Skip them for one commit with `LEFTHOOK=0 git commit` or `git commit --no-verify`.

## Language

Everything this repository publishes is English, except the translations of the user documentation in the trees beside `docs/en/`: the Markdown documents, GitHub Issues, pull request titles and bodies, commit messages, and the labels of automated tests (`describe` / `it`, `test`, `t.Run`, `group` / `testWidgets`). Outside those trees, Japanese appears only where it is quoted as code: a UI string in an example and the values in `locales/*.json`. Test fixtures, development seed rows, and the copy a test asserts are English too, except in a test whose subject is the language itself. The rule, the two kinds of test that may use Japanese, and the other edge cases are in the [Documentation, test labels, and GitHub Issues: English](AGENTS.md#documentation-test-labels-and-github-issues-english) section of `AGENTS.md`.

## Where the conventions live

The rules are kept next to the code they govern, in two kinds of file, or in a skill when only some of the work needs them, and there is deliberately no index of them: an index has to be edited every time a directory gains or loses one, and the copy that is forgotten is the one a reader trusts.

- An **`AGENTS.md`** states the conventions a change under its directory must follow and the commands that verify it. The root [`AGENTS.md`](AGENTS.md) holds the repository-wide policy — the language rule, how a change is split into pull requests and verified before a push — and each domain's file holds what is specific to that domain.
- A **skill** under [`skills/`](skills/) carries in full a standard that applies only to some of the work: `coding-standards` for environment variable names, date and time handling, React Effects, and the other coding standards, and `writing-standards` for documentation pages, their translations, and the words a screen uses for a credited creator. Each standard is in a reference file beside the skill's `SKILL.md`, which lists them.
- A **`README.md`** is the reference for what a directory holds, what it exports or serves, the environment variables it reads, and how to run it.

Before changing a file, read the `AGENTS.md` and the `README.md` in its directory and in every directory above it, up to the repository root. Every one of them applies, and the nearest one is the most specific. The same walk lists them for you:

```bash
git diff --name-only origin/main...HEAD | while read -r file; do
  dir=$(dirname "$file")
  while :; do
    for doc in AGENTS.md README.md; do [ -f "$dir/$doc" ] && echo "$dir/$doc"; done
    [ "$dir" = "." ] && break
    dir=$(dirname "$dir")
  done
done | sort -u
```

The rules are written for coding agents and human contributors alike.
