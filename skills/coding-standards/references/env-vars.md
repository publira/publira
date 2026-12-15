# Environment variables: `PUBLIRA_*`

Every environment variable that **only this repository's own code reads** is named `PUBLIRA_*`. A variable keeps its outside name only when the software that consumes the value looks that name up itself.

That test — who performs the lookup — is the whole rule. It is not about whether a name is conventional, and not about whether the value belongs to a third party.

| Category | Naming | Examples |
| --- | --- | --- |
| Only this repository's code reads it | `PUBLIRA_*` | `PUBLIRA_DB_URL`, `PUBLIRA_PUBLIC_API_ADDR`, `PUBLIRA_S3_BUCKET`, `PUBLIRA_S3_ENDPOINT`, `PUBLIRA_REDIS_URL` |
| An external SDK / framework / runtime reads it out of the environment itself | keep the name that software documents | `AWS_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` (AWS SDK, `aws` CLI), `NODE_ENV`, `PORT`, `HOSTNAME` (Next.js standalone server), `CI`, `NEXT_PHASE`, `NEXT_PRIVATE_*`, `__NEXT_*`, `OTEL_*` (OpenTelemetry SDK), `PNCH_*` (`@publira/next-cache-handlers`) |

## Names that look like exceptions and are not

- **`S3_*`** were never AWS SDK variables — the development scripts under `scripts/` and `e2e/` read them — so they are `PUBLIRA_S3_BUCKET`, `PUBLIRA_S3_ENDPOINT`, `PUBLIRA_S3_FORCE_PATH_STYLE`, and so on. Only the `AWS_*` credentials and region in the table above are looked up by the SDK and the `aws` CLI.
- **`AUTH_SECRET` is not an Auth.js variable.** This repository does not use Auth.js / NextAuth; the only reader is `resolveAuthSecret()` in `packages/web-session`, which encrypts the session JWE with `jose`. Hence `PUBLIRA_AUTH_SECRET`.
- **`NEXT_*` is not a blanket exception.** Next.js itself reads `NEXT_PHASE`, `NEXT_PRIVATE_DEBUG_CACHE`, and `__NEXT_DEV_SERVER`. The cache variables are not among them: `@publira/next-cache-handlers` is a package of its own that looks up `PNCH_*` itself, and the token the Go server sends to each app's `/api/v1/revalidate` is the server's `PUBLIRA_REVALIDATE_TOKEN`. A `NEXT_` prefix on either would only make it look like a framework setting.
- **A test-harness knob is not outside the rule.** The E2E lifecycle's own variables are read by `e2e/scripts/*` and by nothing else — Playwright looks up `PLAYWRIGHT_*` and `CI`, Compose looks up `COMPOSE_PROJECT_NAME`, and `e2e/compose.yaml` interpolating a name this repository chose is substitution, not a lookup Compose performs of its own. They are therefore `PUBLIRA_E2E_*`, keeping the `E2E_` segment so they do not read as production settings beside the runtime variables an app consumes.
- **`HOST` is not a Node.js variable.** Node.js's `http` server binds whatever address its caller passes and looks nothing up; only Next.js's standalone server reads `HOSTNAME` by itself. The email renderer's bind address is therefore `PUBLIRA_EMAIL_RENDERER_HOST`.
- **A de-facto generic name is not a vendor name.** Nothing looks up `REDIS_URL` by itself: the Go server hands the URL to its Redis client explicitly, and `@publira/next-cache-handlers` reads `PNCH_REDIS_URL`. The server's variable is therefore `PUBLIRA_REDIS_URL`, the same category as `PUBLIRA_DB_URL`, and a web app sharing that Redis is given the same value as `PNCH_REDIS_URL`.

## Variables a GitHub Actions workflow declares

A step's `env:` is how its inline `run:` script receives an expression's value as a shell variable instead of having the expression pasted into the script text. The variable lives for that one step and its only reader is the script written beside it, so it is outside the rule and keeps a plain name: `APP_NAME`, `DOCKER_TASK`, `SCORE`, the `FILTER_*` variables of `Detect changes`, and the per-job result variables of `Summary`. Handing the value on as an argument, as `task docker:smoke:web "APP_NAME=${APP_NAME}"` does, keeps it inside the step. A variable only `${{ env.* }}` expressions read is outside the rule on the same terms: the runner evaluates an expression before any program starts, and no program looks the name up. The reason the prefix exists — turbo's strict env mode passes only `PUBLIRA_*` through — never reaches a variable that does not leave its step.

The line is the same test as everywhere else, who reads the value. A variable the step hands to a program, script, or task that reads it out of its environment is looked up by this repository's code, and is `PUBLIRA_*` even though a workflow declares it: `PUBLIRA_TEST_OPENSEARCH_IMAGE` for `go test`, `PUBLIRA_E2E_GROUP` for the E2E scripts, `PUBLIRA_FLUTTER_PRECACHE` for `scripts/setup-flutter.sh`.

The version pin of an outside tool a workflow installs is the exception to that line, and keeps its `<TOOL>_VERSION` name whoever reads it; so does the pin of the release's content recorded beside it, such as `SQLC_LINUX_AMD64` or `FLUTTER_COMMIT`. `GOLANGCI_LINT_VERSION` reaches only `${{ env.* }}` expressions, the `tool-install` action reads `SQLC_VERSION`, `MIGRATE_VERSION`, and `WAIT4X_VERSION` from its environment, the maintenance bot's setup in `.chachamaru/regenerate.yml` reads `TASK_VERSION`, `SQLC_VERSION`, and `BUF_VERSION` with the `_LINUX_AMD64` pin beside each, and `scripts/setup-flutter.sh` reads `FLUTTER_VERSION` and `FLUTTER_COMMIT` the same way; all of them conform. Such a value only says which release of someone else's software to fetch and configures nothing this repository runs, so who looks it up does not change what it is. A value that does configure this repository's code, such as `PUBLIRA_FLUTTER_PRECACHE` beside `FLUTTER_VERSION`, is still `PUBLIRA_*`.

## Adding a variable

`turbo.jsonc`'s `dev` task declares `"passThroughEnv": ["PUBLIRA_*"]`, and turbo defaults to strict env mode. A conforming name reaches the dev servers with no further edit; a non-conforming one needs a hand-written exception in `turbo.jsonc`, `.devcontainer/compose.yaml`, `e2e/scripts/*`, `e2e/bootstrap/scripts/*`, and CI — and wherever that exception is missed, the variable silently does nothing while everything still starts.

- **Do not add an entry to `passThroughEnv`** to make a non-`PUBLIRA_*` name reach an app. Rename the variable. An entry there is for a name that is genuinely someone else's, which is why `PORT` has one.
- Add the variable to the owning README (`server/README.md`, `server/cmd/*/README.md`, `apps/*/README.md`, `packages/*/README.md`) in the same change.
- The current inventory is `git grep -o 'os\.Getenv("[A-Z0-9_]*")' -- server` and `git grep -oE 'process\.env\.[A-Z0-9_]+' -- apps packages`.
