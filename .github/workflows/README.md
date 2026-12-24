# GitHub Actions workflows

| Workflow | File | Purpose |
| --- | --- | --- |
| `CI` | [`ci.yml`](./ci.yml) | Validation jobs described below. |
| `Organize issues` | [`organize-issues.yml`](./organize-issues.yml) | Issue-maintenance automation. |
| `Review` | [`review.yml`](./review.yml) | The moments a pull request asks for review. |
| `Review labels` | [`review-labels.yml`](./review-labels.yml) | Review-support automation that writes to the pull request, run when `Review` completes. |
| `Release notes` | [`release-notes.yml`](./release-notes.yml) | The Upgrade notes of every pull request, checked, and collected into the release a tag publishes. |
| `Release images` | [`release-images.yml`](./release-images.yml) | The images of the release a tag publishes, pushed to `ghcr.io/publira`; called by `Release notes`. |
| `Scan` | [`scan.yml`](./scan.yml) | The vulnerability scans of the Go modules and the dependencies; called by `CI` and `Weekly scan`. |
| `Weekly scan` | [`weekly-scan.yml`](./weekly-scan.yml) | The vulnerability scans run on `main` every week, and the Issue that holds what they find. |

## Organize issues

[`organize-issues.yml`](./organize-issues.yml), named `Organize issues`, is the home for Issue-maintenance jobs. Add work by job; it uses `actions/github-script` and does not check out the repository.

| Displayed job | Purpose |
| --- | --- |
| `Label area from issue form` | Give a new Issue the `area/*` labels its reporter picked in the issue form. |

`Label area from issue form` is triggered by an opened Issue. The forms under [`.github/ISSUE_TEMPLATE/`](../ISSUE_TEMPLATE/) can pre-set the Issue type but not a label chosen from a dropdown, so each **Area** option carries the label it stands for in parentheses, and the job reads those `area/*` names back out of the rendered **Area** section and applies them. Only labels the repository already defines are applied, since adding an unknown label would create it; an Issue with no **Area** section, or one filed without a form, is left alone.

## Weekly scan

[`weekly-scan.yml`](./weekly-scan.yml), named `Weekly scan`, runs the vulnerability scans on `main` every Monday at 05:00 UTC, and whenever it is started by hand through `workflow_dispatch`. A pull request is held only to the advisories it brings, and most advisories are published after their dependency merged, so this run is the one that holds `main` to every finding. The scans are the jobs of [`scan.yml`](./scan.yml), named `Scan`, which `CI` calls for `Scan / Go` and `Scan / Dependencies` too: the same steps, the same scripts, and the same ignore files. Here they run with no base, so they hold every finding to the ignore file, as [Vulnerability scan](#vulnerability-scan) and [Dependency scan](#dependency-scan) describe.

| Displayed job | Purpose |
| --- | --- |
| `Scan / Go` | `scripts/check-go-vulns.sh` with no base, its output and exit status uploaded as the artifact `scan-report-go`. |
| `Scan / Dependencies` | `scripts/check-dependency-vulns.sh` with no base, its output and exit status uploaded as the artifact `scan-report-dependencies`. |
| `Report` | Read both reports with [`scripts/scan-report.ts`](../../scripts/scan-report.ts), and open, update, or close the Issue. |

The scans hold `contents: read` and `Report` `issues: write`, through `GITHUB_TOKEN`, and no other secret. A run started on a branch other than `main` scans that branch and skips `Report`.

### The Issue it keeps

`Report` keeps one Issue, titled `Known vulnerabilities on main` and labelled `security`, whose description starts with the marker `<!-- publira-weekly-scan fingerprint=… -->`. A run finds the Issue as the open one whose description starts with the marker, so the title can be edited and labels added without losing it. A scan's findings are the `::error` annotations its script prints, which are exactly what the job fails on; `scripts/scan-report.ts` reads them, and its behaviour is covered by `scripts/scan-report.test.ts`.

- A run that finds something opens the Issue when none is open. Otherwise it rewrites the description with the findings and the commit it scanned, and comments only when the findings differ from the ones the description listed, so a week with nothing new sends no notification.
- A run in which both scans finish and find nothing closes the Issue as completed, with a comment linking the run. A finding after that opens a new Issue.
- A run in which a scan does not finish, and the other finds nothing, leaves the Issue as it is, and `Report` fails along with the scan.

### Handling the Issue

Handle each finding the Issue lists in a pull request of its own, as [Handling a finding](#handling-a-finding) and [Handling a dependency finding](#handling-a-dependency-finding) describe: move to a fixed version, or accept the finding with an ignore entry and file the Issue that lifts it. An expired entry is listed as well, and is renewed or removed the same way. The next run closes the Issue once nothing is left; start `Weekly scan` by hand to close it without waiting for Monday.

## Review

Review support is two workflows. [`review.yml`](./review.yml), named `Review`, runs on `pull_request` (`opened` and `ready_for_review`) with no permissions, and its one job, `Review requested`, only succeeds: the token a fork's pull request runs with is read-only, so nothing that writes to the pull request can run there. [`review-labels.yml`](./review-labels.yml), named `Review labels`, is the home for the jobs that do, and runs on `workflow_run` when a `Review` run that a pull request started succeeds. Add work by job.

| Workflow | Displayed job | Purpose |
| --- | --- | --- |
| `Review labels` | `Label review size` | Give a pull request one `size/*` label computed from its diff. |

A `workflow_run` run executes the workflow from the default branch with this repository's token, whichever repository the pull request comes from. It finds the pull request through `GET /repos/{owner}/{repo}/pulls`, filtered by the head repository's owner and the branch the `Review` run was for, rather than through the event's `pull_requests` list, which is empty for a fork; a branch that heads no open pull request, or more than one, is left alone. Nothing the `Review` run produced is read, since that run executes the workflow file as the pull request proposes it.

### Review size

A diff's line count says little about how much review a pull request needs: a lock-file refresh and a rewrite of the session cookie handling can both read as `+400 −120`. The label states the expected review load, so the queue can be sorted by cost and an outlier is visible as a candidate to split. It describes a pull request; it does not gate anything, and it is not recomputed on `synchronize` — the label is a snapshot from the moment review was requested.

#### The score

[`scripts/pr-size.ts`](../../scripts/pr-size.ts) reads a unified diff on standard input and prints the score and the bucket, so a local run and the workflow agree on the number by construction:

```bash
git diff origin/main...HEAD | node scripts/pr-size.ts
```

```
score = Σ over changed files ( coefficient(path) × significant_lines(file) )
```

`significant_lines` counts added and removed lines together, skipping the lines that carry no information: blank lines, lines whose trimmed content is only delimiters (`{`, `}`, `(`, `)`, `[`, `]`, `,`, `;`, and combinations such as `});`), and lines that hold only a JSX tag (`</Card>`, `<Separator />`, `<CardHeader>`, `<>`, `</>`, and the `>` / `/>` that closes a tag the formatter broke across lines). A closing tag is the JSX brace, and dropping it here is truer than discounting a whole language for it.

`coefficient(path)` weights a line by what it costs to read. Generated and vendored output is already excluded from review by `.gitattributes` and `.coderabbit.yaml`, so it weighs nothing; the scorer reads those paths from `.gitattributes` rather than listing them a second time. The first matching row wins, so a more specific kind sits above the kind that would otherwise swallow it.

| Path or kind | Coefficient |
| --- | --- |
| Generated and vendored (`linguist-generated` / `linguist-vendored` in `.gitattributes`), `pnpm-lock.yaml`, `mobile/pubspec.lock`, `skills-lock.json`, `.devcontainer/devcontainer-lock.json` | 0 |
| Fixtures, test data, snapshots, `locales/*.json`, the vector sources of the committed images (`assets/**/*.svg`) | 0.2 |
| Markdown and other documentation | 0.3 |
| Tests (`*_test.go`, `*.test.ts`, `*.test.tsx`, `*.spec.ts`, `*.spec.tsx`, `*_test.dart`, `e2e/**`, `mobile/test/**`, `mobile/integration_test/**`) | 0.5 |
| Workflows and configuration (YAML, JSON, TOML, XML, and the mobile platform property files) | 0.7 |
| React components (`*.tsx`) | 0.9 |
| Application and package source (Go, TypeScript, Dart), and every path the table does not name | 1.0 |
| Contracts (`proto/**`, `db/migrations/**`, `db/query/**`) | 1.5 |

`*.tsx` is discounted for what the tag filter cannot reach: the formatter puts one attribute per line, so a component's props arrive as attribute-only and opening-tag lines, each cheaper to read than a line of logic. It is not discounted for being React — the hazards that make a component hard to review (a props-to-state Effect, the Server/Client boundary, `use cache` placement) sit in a handful of lines and do not grow with the size of the tree, which is what the one-bucket raise allowed under **The review-size label** in `AGENTS.md` is for.

| Bucket    | Score      |
| --------- | ---------- |
| `size/xs` | ≤ 60       |
| `size/s`  | ≤ 200      |
| `size/m`  | ≤ 600      |
| `size/l`  | ≤ 1600     |
| `size/xl` | above 1600 |

Coefficients and thresholds live in `scripts/pr-size.ts`; its classification and bucket assignment are covered by `scripts/pr-size.test.ts`. `scripts/` sits outside the pnpm workspace, so Vitest does not reach it: the tests run under `node --test` through `pnpm test:scripts`, which `pnpm preflight` and the `Test / TypeScript` job both call.

#### The job

`Review requested` skips an `opened` event for a draft, so a pull request opened as a draft is labelled when it is marked ready and one opened ready is labelled immediately. A push (`synchronize`) does not trigger it, which is what makes the label a snapshot rather than a running score. A pull request turned back into a draft by the time `Label review size` runs is left alone.

The job holds `contents: read` and `pull-requests: write`, and it never checks out the head branch — `workflow_run` resolves to the default branch, so the scorer that runs is the one that was reviewed and merged. A job's `permissions` block replaces the workflow's `permissions: {}` rather than adding to it, so the read the checkout needs has to be spelled out in the job. It reads per-file patches from `GET /repos/{owner}/{repo}/pulls/{number}/files` and pipes them to that scorer; where the API omits a patch (a binary or oversized file), it stands in one significant line for each addition and deletion the API counted.

A pull request that already carries a `size/*` label is left alone and the run log says so. A label the author set — an agent following `AGENTS.md`, or a human who has judged the review load — wins over the mechanical score. The job asks `GET /repos/{owner}/{repo}/pulls/{number}` for the pull request's current labels rather than reading the list the event payload carries: `gh pr create --label` applies its label in a request of its own once the pull request exists, so the payload can still describe it as unlabelled and the label would be scored over.

## Release notes

[`release-notes.yml`](./release-notes.yml), named `Release notes`, carries what an operator has to act on from the pull request that makes the change to the notes of the release that ships it. The pull request template's **Upgrade notes** section is where that is written, and [`scripts/upgrade-notes.ts`](../../scripts/upgrade-notes.ts) both reads it and writes the release's section; its behaviour is covered by `scripts/upgrade-notes.test.ts`.

| Displayed job | Trigger | Purpose |
| --- | --- | --- |
| `Check upgrade notes` | `pull_request`: `opened`, `edited`, `reopened`, `synchronize` | Fail a pull request whose diff makes a change an operator may have to act on while its Upgrade notes section is empty or missing. |
| `Check version` | A pushed tag of the form `v1.2.3` or `v1.2.3-rc.1` | Fail a tag whose commit `main` does not contain, or whose commit carries any other version in a `package.json`, naming each such file. Find the release before it, prereleases aside, for `Images` to stamp into the server. See [Cutting a release](#cutting-a-release). |
| `Images` | The same tag, once `Check version` succeeds | Run [`release-images.yml`](./release-images.yml): push the release's images. See [Release images](#release-images). |
| `Write notes` | The same tag, once `Check version` succeeds, beside `Images` | Write the Upgrade notes section of the release from the pull requests it carries. |
| `Publish release` | The same tag, once `Images` and `Write notes` succeed | Publish the GitHub Release of the tag, its notes opening with the Upgrade notes section, with the Compose install and its signature attached. |

### The check

The check fails while the section is empty when the diff:

- adds a migration under `db/migrations/`,
- changes what the edge has to do: the routing contract in `infra/proxy/README.md`, or the English page operators configure their edge from, `docs/en/2-deployments/4-edge/index.md`, but not the sample proxy configurations beside the contract, which an operator rewrites for their own edge,
- changes `server/internal/dbroles/dbroles.go`, which lists the roles `publiractl db roles` asks a password for,
- adds or removes a service, a secret, or a volume in `infra/deploy/compose.yaml`,
- starts or stops reading a `PUBLIRA_*` variable in `server/`, `apps/`, `packages/`, or `infra/` other than the sample proxy configurations, outside tests and Markdown, judged against the base branch it runs from, or
- changes more files than the files endpoint lists, which is 3,000: a change among the files it leaves out cannot be told apart from none.

`None.` answers it as well as a note does: the check makes sure the question was asked, and the author answers it. A diff that touches none of those passes with the section empty. `CI / Summary` stays the only required check, so a red `Check upgrade notes` holds a pull request through review rather than through the merge queue.

### Cutting a release

A release is cut from a release commit, which sets `version` in every `package.json` the repository tracks, the root included, to the release's number and changes nothing else. [`scripts/release-version.ts`](../../scripts/release-version.ts) makes it with `set` and checks it with `check`, and its behaviour is covered by `scripts/release-version.test.ts`. Between releases every `package.json` keeps the root's version: a package added with any other, copied from a sibling or from anywhere else, fails `Test / TypeScript` in the pull request that adds it, so the release commit never meets a file left behind. `mobile/pubspec.yaml` is not one of them: the app's version is given at build time with `--build-name`. The commit lands through a pull request like any other change, and every release has one, even when every file already carries the number and the commit is empty, so a release tag always sits on the commit that merges a release pull request. The steps, from choosing the version to checking the published Release, are the [`release` skill](../../skills/release/SKILL.md).

The `v` belongs to the name of the release: the Git tag, and the subject of the release commit and its pull request, which name the release the tag will mark. The version is the bare number, and the workflow takes the `v` off the tag to use it everywhere else: in the check against the `package.json` files, in the image tags, and in the version linked into the Go binaries. A tag without the `v` starts no release, and a tag with a suffix, such as `v1.1.0-rc.1`, is a prerelease held to the same rule, so it gets a release commit of its own.

A tag runs `Check version`, then `Images` and `Write notes` side by side, then `Publish release`, each only once the ones before it succeed. `Check version` refuses a tag whose commit `main` does not contain, and then runs `node scripts/release-version.ts check` with the version, refusing a tag whose commit carries any other version in any of those files. A refused tag is stopped before `Images` starts, so it pushes nothing to `ghcr.io` and publishes no Release; the job's log names the commit that is not on `main`, or each file that does not match. `Images` holds the Release back until every image is pushed, as [Release images](#release-images) describes. `Write notes` installs the root package's dependencies to render the Upgrade notes, and holds only `contents: read` and `pull-requests: read`; it hands `Publish release` the notes as an artifact. `Publish release` holds `contents: write` and the `id-token: write` the signature needs, so it installs nothing: it runs the checkout, the packaging script, cosign, and `gh`, and nothing a dependency of the repository ships runs where the token that signs the archive or writes the Release is reachable. It creates the Release of the tag, marked as a prerelease when the tag has a suffix, and replaces the notes of one that already exists, which is also what a re-run of it does. It attaches `publira-deploy-<version>.tar.gz`, the Compose install that [`scripts/package-deploy.sh`](../../scripts/package-deploy.sh) writes from `infra/deploy/` at the tag, and `publira-deploy-<version>.tar.gz.sigstore.json`, the bundle of the keyless cosign signature the job makes over it, and a re-run replaces both. A re-run of `Publish release` alone publishes the notes `Write notes` wrote; re-running `Write notes` writes them again from the pull requests as they read now, and runs `Publish release` after it.

A tag push runs the workflows as the tagged commit has them, so the check on `main` holds only for a commit whose workflow still carries it. What keeps a tag off any other commit is the repository ruleset `release tags`: it targets `refs/tags/v*`, and only the repository admin role, its bypass actor, can create, move, or delete a matching tag. Anyone else's push of such a tag is rejected before any workflow runs.

The notes cover the commits since the nearest earlier release tag the new one descends from, skipping prereleases unless the new tag is one. They open with **Upgrade notes**, holding the section of every pull request in that range that says more than `None.`, under the pull request's title, or a sentence saying no change asks anything. The list GitHub generates of every pull request in the range follows, and gives way to a comparison link when the two together would not fit in a release. The first release has no earlier one to upgrade from, so its Upgrade notes say so, and it has no list.

### Release images

[`release-images.yml`](./release-images.yml), named `Release images`, runs only as the `Images` job of `Release notes`, so the Release is published after its images and never names a tag an operator cannot pull yet. A failed image build or scan holds the Release back; re-running the failed jobs resumes from there.

| Displayed job | Purpose |
| --- | --- |
| `Images / Build / <name> (<arch>)` | Build one image for one architecture from the tagged commit, and push it by digest, untagged. |
| `Images / Scan` | Scan every image the builds pushed with Trivy, and fail on a critical finding in the layers `infra/docker/` adds. See [Image scan](#image-scan). |
| `Images / Publish` | Once the scan passes, tag each image's two digests as one multi-architecture image, sign it, then read every tag back signed out and verify it. |

It pushes `ghcr.io/publira/<name>:<version>`, the version being the Git tag without its `v` (`1.2.3` for `v1.2.3`), for `publira`, `publiractl`, `web-storefront`, `web-admin`, `web-platform`, and `email-renderer`, the names [`infra/deploy/compose.yaml`](../../infra/deploy/compose.yaml) composes, so `PUBLIRA_IMAGE_REGISTRY=ghcr.io/publira` and `PUBLIRA_IMAGE_TAG=<version>` run a release unedited. `Release notes` passes the version in as the `version` input, and the version of the release before it, prereleases aside, as `previous`. Each image is built with the arguments `pnpm verify:docker:full` gives it, the Go images with `VERSION` set to the version, `publira` with `PREVIOUS_RELEASE` set to the previous release's, for `linux/amd64` and `linux/arm64` on a runner of each architecture, and is labelled with `org.opencontainers.image.source`, `.version`, and `.revision`. Its manifest carries the `org.opencontainers.image.base.name` and `.base.digest` annotations, naming the image the last `FROM` of its Dockerfile starts from as that line pins it, and the build fails on a last `FROM` that pins no digest. It is pushed under the exact version and no other: no `latest`, no `1.2`. BuildKit attaches an SPDX SBOM and SLSA provenance (`mode=max`) to each architecture's image, stored as an attestation manifest the index lists beside it under the platform `unknown/unknown`. `Images / Publish` signs each index by its digest with keyless cosign, through the job's OIDC token, so the signature names `release-images.yml` at the release's tag and covers the attestations the index names. It then checks, signed out, that each index lists `linux/amd64` and `linux/arm64`, an attestation manifest for each, and a signature that verifies against that identity. How an operator verifies an image and reads its attestations is in [Verify a release](../../docs/en/2-deployments/10-releases.md#verify-a-release).

The build and publish jobs hold `packages: write` through `GITHUB_TOKEN`, `Images / Scan` only `packages: read`, and `Images / Publish` `id-token: write` for the signature, and no other secret. A package a workflow creates can start out private, and `GITHUB_TOKEN` cannot change its visibility, so `Images / Publish` fails naming each package it cannot read signed out until an organization owner makes it public.

#### Image scan

`Images / Scan` runs [`scripts/scan-image.sh`](../../scripts/scan-image.sh) for every image and architecture the builds pushed, and hands the results to [`scripts/image-vulns.ts`](../../scripts/image-vulns.ts), whose behaviour is covered by `scripts/image-vulns.test.ts`. The script reads the image from the registry by digest with the Trivy version pinned in [`package.json`](../../package.json), for critical findings only, and resolves the layers of the base image its annotations name for that architecture. An image starts with every layer of its base, so each finding is either in one of those layers or in one the Dockerfile adds.

The job fails on:

- a critical finding in a layer the Dockerfile adds — a package `apt-get install` brings, or a module or a binary a `COPY` puts in — that [`infra/docker/trivy-ignore.json`](../../infra/docker/trivy-ignore.json) does not list. The log names the image and the platform, the advisory, the package and the version that fixes it, and the layer, by its position, its digest, and the instruction that made it;
- an entry whose `expires` date has passed, whether or not any image still carries the finding;
- an entry without an `id`, a `reason`, or an `expires` date, or an `id` listed twice;
- an image that does not start with the layers of the base its annotations name.

A critical finding in the base image's layers is a warning in the log and a row of the job summary, and passes: what removes it is a release of the base image, which no change here brings forward. The summary also lists every finding an entry accepts, with its reason and its expiry. An entry no image needs any more is a warning: delete it.

Reproduce the scan of a pushed image with `pnpm scan:image <image>@<digest> <amd64|arm64> <dir>/<name>/<arch>`, then `node scripts/image-vulns.ts infra/docker/trivy-ignore.json <dir>`. An image built without the base annotations cannot be scanned this way.

##### Handling a finding

1. Read the advisory at the link the log gives, and the instruction behind the layer, to see which package brings it and what reaching it would take.
2. When a fixed version exists, move to it. A Debian package is fixed by the next build once the fix is in the Debian release the image runs on, so re-running every job of the release run, not only the failed ones, builds the images again with it. A module or a package of this repository's own is raised in a pull request, as is a base image a fix needs.
3. When the fix cannot land yet — no release fixes it, or it needs work of its own — accept it with an entry, and file the Issue that lifts it:

   ```json
   {
     "ignore": [
       {
         "id": "CVE-YYYY-NNNN",
         "reason": "Which package of which image carries it, why it is accepted, and the Issue that removes the entry.",
         "expires": "YYYY-MM-DD"
       }
     ]
   }
   ```

   The `id` is the advisory as Trivy reports it, a CVE or a GHSA ID, and the entry accepts it in every image. It suppresses the finding through the `expires` day, in UTC, and fails the job from the next. Choose a date weeks away rather than months, so the finding is judged again while the reason is still true.

4. When an entry expires, fix the finding, or judge it again and set a new date with a reason that says what changed.

A release the scan holds has tagged no image under its version, so a fix or an entry that lands in a pull request reaches it the way the release commit does: through a new release pull request and the tag moved onto the commit that merges it, as the [`release` skill](../../skills/release/SKILL.md) describes.

# CI workflow

[`ci.yml`](./ci.yml), named `CI`, defines job layout, triggers, path filters, and failure triage. This file is the primary source of truth for _which jobs run when_; domain READMEs and AGENTS files define _what each job verifies_.

Implementation:

- Workflow: [`ci.yml`](./ci.yml)
- Job planning—selected jobs and Docker matrix: [`scripts/ci-plan-jobs.sh`](../../scripts/ci-plan-jobs.sh)
- The Flutter SDK for the mobile jobs, restored from its cache or installed: [`.github/actions/flutter-setup`](../actions/flutter-setup/action.yml), through [`scripts/setup-flutter.sh`](../../scripts/setup-flutter.sh)
- The JDK, the Android NDK and CMake, the emulator and its system image, the Gradle cache, and the app's dependencies for the jobs that build the Android app: [`.github/actions/mobile-android-setup`](../actions/mobile-android-setup/action.yml), installing the SDK packages through [`mobile/scripts/android-packages.sh`](../../mobile/scripts/android-packages.sh)
- Go, the module cache (downloading the modules, retried once, when it misses), and the build cache of the compile a job runs, for every job that uses Go: [`.github/actions/go-setup`](../actions/go-setup/action.yml)
- Ubuntu packages, from the archives cached by package set where the cache has them, with a mirror that stalls or throttles the download dropped for the rest of the job: [`.github/actions/apt-install`](../actions/apt-install/action.yml)
- Saving the Go module cache, that build cache, the Gradle cache, the apt archive cache, the Playwright browser cache, and the Swift package cache on `main`, skipped by a run whose commit is no longer `main`'s tip: [`.github/actions/main-cache-save`](../actions/main-cache-save/action.yml)
- CLI binaries from upstream GitHub Releases pinned in [`package.json`](../../package.json), with platform selectors in [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml). CI installs the workspace from the lockfile and invokes its tools with `pnpm <command>`. To update a CLI pin by hand, run `pnpm install --lockfile-only` after editing `package.json`. For GitHub API rate limits during resolution, set `GH_TOKEN` for that command to a token scoped to read public release metadata. CI uses the resolved assets directly from the lockfile.
- pnpm, Node.js, and the pnpm store cache through [`.github/actions/pnpm-setup`](../actions/pnpm-setup/action.yml), with a second attempt when the first fails.
- Migration version ordering for `Test / DB Migrations`: [`scripts/check-migration-order.sh`](../../scripts/check-migration-order.sh)
- Long locks on existing tables in the migrations a pull request adds, for `Test / DB Migrations`: [`scripts/check-migration-locks.ts`](../../scripts/check-migration-locks.ts)

[`infra/docker/AGENTS.md`](../../infra/docker/AGENTS.md) is authoritative for Docker image placement, and [`infra/docker/README.md`](../../infra/docker/README.md) for build steps and Docker-specific triage. This document covers only how the `Docker` job is started by CI.

## Jobs

| Displayed job | Contents | Details |
| --- | --- | --- |
| `Detect changes` | Evaluate path filters and select jobs and Docker matrix entries. | This file |
| `Lint and Format` | `pnpm check` across every file type that oxfmt supports, which includes the repository's own oxlint rules from `@publira/oxlint-plugin` (the `<svg>`-in-JSX and design-token guards), then `pnpm reader-parity:check`, which holds the mobile app's reader parity matrix to web-storefront. | [`apps/AGENTS.md`](../../apps/AGENTS.md) |
| `Check` | Locale-catalog, `sqlc`, and buf-generated drift; `buf lint` and `buf format` on `proto/`; `buf breaking` against the newest release tag through `scripts/check-proto-compat.sh`; the `docs/` contract and the step its translations keep with `docs/en/`, and `pnpm typecheck`, which checks the workspace packages and the TypeScript under `scripts/`. On `main`, saves the Go module cache every Go job restores. | [`AGENTS.md`](../../AGENTS.md), [`proto/README.md`](../../proto/README.md#compatibility-with-the-previous-release), [`docs/README.md`](../../docs/README.md) |
| `Lint / Go` | `go mod tidy` drift guard, then `golangci-lint run ./...` in `server/`. | [`server/AGENTS.md`](../../server/AGENTS.md) |
| `Lint / Rust` | `cargo fmt --check`, then Clippy with every warning an error, in `image-server/`. | [`image-server/README.md`](../../image-server/README.md) |
| `Scan / Go` | `govulncheck ./...` in `server/` through `scripts/check-go-vulns.sh`, on the change and on the commit it goes onto, failing on a reachable vulnerability the change brings that `server/govulncheck-ignore.json` does not accept. The job is defined in `scan.yml`, which `Weekly scan` calls too. | [Vulnerability scan](#vulnerability-scan) |
| `Scan / Dependencies` | osv-scanner over `pnpm-lock.yaml`, `mobile/pubspec.lock`, and `image-server/Cargo.lock` through `scripts/check-dependency-vulns.sh`, on the change and on the commit it goes onto, failing on a high or critical advisory the change brings that `osv-scanner.toml` does not accept; then `scripts/check-cargo-licenses.sh`, which fails on a crate without an allowed license. The job is defined in `scan.yml`, which `Weekly scan` calls too. | [Dependency scan](#dependency-scan) |
| `Test / Go (<share>, PostgreSQL <major>)` | `go test -count=1` in `server/` on one share of the packages `go test ./...` finds, as [`scripts/go-test-share.sh`](../../scripts/go-test-share.sh) assigns them: `search`, which first builds the OpenSearch and Elasticsearch images its tests run on, `api`, or `other`. Each share runs on [both PostgreSQL majors](#postgresql-majors), on 19 only its packages that can start a PostgreSQL container. On `main`, the PostgreSQL 18 entry saves the share's `test-<share>` Go build cache. | [`server/AGENTS.md`](../../server/AGENTS.md) |
| `Test / Rust (<arch>)` | `cargo test` in `image-server/` on amd64 and on arm64, compiling the native codecs for each. | [`image-server/README.md`](../../image-server/README.md) |
| `Test / TypeScript` | `pnpm test`, then `pnpm test:scripts` for the `node --test` suites under `scripts/`. | [`apps/AGENTS.md`](../../apps/AGENTS.md) |
| `Test / Bash` | ShellCheck and shfmt across tracked Bash files, then `pnpm test:dev-env`, `pnpm test:e2e:lib`, and `pnpm test:mobile:device-ports` for the isolated development-profile and E2E-stack Bash libraries and the device ports the mobile integration tests use. | This file |
| `Test / DB Migrations (PostgreSQL <major>)` | Append-only, version-ordering, and lock guards on `db/migrations/` in the PostgreSQL 18 entry, then empty Postgres of [each major](#postgresql-majors): `migrate up` → `down -all` → `up`. | [`db/AGENTS.md`](../../db/AGENTS.md) |
| `Test / Mobile` | `pnpm install:mobile` and `pnpm check:mobile`, then a check that they left nothing under `mobile/` changed or added, which fails a dependency update whose committed plugin registrants under `mobile/linux/flutter/` no longer match the plugins it resolves. | [`mobile/README.md`](../../mobile/README.md) |
| `Test / Mobile Android` | A production APK from `mobile/config/app.example.yaml` through `pnpm build:mobile`, signed with a throwaway upload key. | [`mobile/README.md`](../../mobile/README.md) |
| `Test / Mobile E2E Build` | `pnpm build:server` once, uploaded as `mobile-e2e-build` for `Test / Mobile E2E (live)`. | [`mobile/README.md`](../../mobile/README.md#integration-tests) |
| `Test / Mobile E2E (<group>)` | `pnpm test:mobile:integration` on an Android emulator of its own: `device` runs every group the app answers on the device and, on `main`, saves the Gradle cache every Android job restores, and `live`, after `Test / Mobile E2E Build`, runs the live group against the public API, the worker, and the seed, on a stack of only the containers it reads. | [`mobile/README.md`](../../mobile/README.md#integration-tests) |
| `Test / Mobile iOS (<part>)` | `PUBLIRA_MOBILE_IOS_TEST_PART=<part> pnpm test:mobile:ios-build` on macOS, each part on a runner of its own: both iOS flavors built with Xcode, unsigned, with the built app's identity checked against the manifest. `dev` builds the dev flavor for the simulator, `production-simulator` the production flavor for the simulator and its refusal of another tenant host, and `production-device` the production flavor for a device and the entitlements of its store configuration. Every part restores the Swift package cache, and on `main`, `dev` saves it when the resolved packages changed. | [`mobile/README.md`](../../mobile/README.md) |
| `Test / E2E Build` | `pnpm build:e2e` once, uploaded as `e2e-build` for every `Test / E2E` entry. | [`e2e/README.md`](../../e2e/README.md#ci) |
| `Test / E2E (<group> <shard>)` | `pnpm e2e:prebuilt` on `e2e-build` for one group of Playwright projects, or one shard of `main`, `admin`, or `docs-screenshots`: readiness, Playwright, teardown, on a stack of its own. The `tracing` entry alone runs its stack with `PUBLIRA_E2E_TRACING=on`. On `main`, saves the Playwright browser cache every E2E job restores. | [`e2e/README.md`](../../e2e/README.md#groups) |
| `Test / E2E Report` | Only when a `Test / E2E` entry failed: every entry's blob report merged into one HTML report. | [`e2e/README.md`](../../e2e/README.md#ci) |
| `Test / E2E Search` | `pnpm e2e:search`: the same lifecycle with OpenSearch in the stack and the server on it, running the catalog search and search settings specs alone. On `main`, saves the same Playwright browser cache when it missed. | [`e2e/README.md`](../../e2e/README.md#catalog-search-on-opensearch) |
| `Test / Restore (PostgreSQL <major>)` | `pnpm e2e:restore` on [each PostgreSQL major](#postgresql-majors): the seeded E2E stack backed up and restored into an empty PostgreSQL, bucket, and Valkey with the commands of the backup runbook, which [`scripts/backup-and-restore.sh`](../../scripts/backup-and-restore.sh) runs and the runbook quotes; the restored database and bucket compared with the ones backed up, then the runbook's **Verify a restore** checks, the last of them as the `restore` Playwright group. | [`e2e/README.md`](../../e2e/README.md#backup-and-restore), [`docs/README.md`](../../docs/README.md#commands-a-script-runs) |
| `Test / Bootstrap (PostgreSQL <major>)` | `pnpm e2e:bootstrap` on [each PostgreSQL major](#postgresql-majors): empty volume, `pnpm run setup`, DB restart, `pnpm dev:all`. | [`e2e/bootstrap/README.md`](../../e2e/bootstrap/README.md) |
| `Test / Routing` | `pnpm e2e:routing`: host, `/rpc`, and `/images` connectivity on Traefik, nginx, and Caddy. | [`e2e/routing/README.md`](../../e2e/routing/README.md) |
| `Test / Deploy` | `pnpm check:deploy`, which also runs the checkout's `publiractl env generate` against `.env.example` and renders the Compose file from the release archive extracted away from the checkout, then `pnpm verify:docker:full` and `pnpm smoke:deploy`: the deployment Compose file brought up from that archive with every image, set up, and reached through its edge, including an image resized through libvips. | [`infra/deploy/README.md`](../../infra/deploy/README.md) |
| `Test / Upgrade` | `pnpm verify:docker:full` and `pnpm smoke:upgrade`: a Compose install of the newest release, from the archive and the images it published and seeded with its own development seed, upgraded to the images built from the change with the commands of the upgrade runbook, which [`scripts/smoke-upgrade-compose.sh`](../../scripts/smoke-upgrade-compose.sh) runs and the runbook quotes; the `upgrade` Playwright group checks every step where the two releases run together, the finished upgrade, and the previous release restored from the runbook's backup. | [`e2e/README.md`](../../e2e/README.md#rolling-upgrade), [`docs/README.md`](../../docs/README.md#commands-a-script-runs) |
| `Build` | `pnpm build` for Web and `pnpm build:server` for Go; on `main`, saves the `build` Go build cache every job that builds the server restores. | This file |
| `Cache / Prune Go build` | On `main` only: deletes every Go build cache entry on `main` but the newest of each kind. | This file |
| `Cache / Prune Playwright browsers` | On `main` only: deletes every Playwright browser cache entry on `main` but the newest. | This file |
| `Docker / <target>` | `pnpm build:docker:*`, then web/node/publiractl smoke tests. | [`infra/docker/README.md`](../../infra/docker/README.md) |
| `Summary` | Final aggregation of every job result. | This file |

### PostgreSQL majors

A release is tested against PostgreSQL 18 and PostgreSQL 19, the majors [Installing](../../docs/en/2-deployments/2-installing.md) names. PostgreSQL 18 is the one the Compose stacks and `internal/testutil` run, and its entries of the jobs below run those images as they are. The PostgreSQL 19 entries hand `postgres:<postgres-version>`, the version their matrix pins, to `PUBLIRA_TEST_POSTGRES_IMAGE`, which each of those images gives way to:

| Job | What runs on PostgreSQL 19 |
| --- | --- |
| `Test / Go` | The packages of each share whose tests link Testcontainers' PostgreSQL module (`scripts/go-test-share.sh <share> --postgres`) |
| `Test / DB Migrations` | The `migrate` round trip, on a service whose version the matrix pins for both majors |
| `Test / Restore` | The whole job |
| `Test / Bootstrap` | The whole job, with `e2e/bootstrap/compose.postgres.yaml` laid over the root `compose.yaml` |

The end-to-end jobs, `Test / E2E`, `Test / E2E Search`, and `Test / Mobile E2E (live)`, run on PostgreSQL 18 alone, so of the Playwright groups only `restore`, which `Test / Restore` runs, runs on PostgreSQL 19 as well.

Renovate moves each pin within its own major and proposes neither a move onto the other: a rule in [`.github/renovate.json5`](../renovate.json5) turns off major updates of `postgres`, and each matrix entry pins its tag and digest as `postgres-version`, under a `# renovate: datasource=docker depName=postgres` line, the annotation the shared Renovate preset reads in workflow matrices. A new major is taken on by hand, by adding a matrix entry beside the two, and the Compose stacks move to it only by a change of their own.

The branch ruleset requires only final aggregation job **`Summary`** (shown as `CI / Summary`). Intermediate jobs can be skipped by filters; `Summary` treats `skipped` as success. The same requirement is what the merge queue on `main` runs, so `Summary` has to be reported on merge-group commits as well as on pull requests.

## Merge queue

`main` is behind a merge queue, so a pull request that satisfies the review and status requirements is merged with **Merge when ready** rather than by hand. GitHub builds a temporary `gh-readonly-queue/main/…` branch from the current `main`, the entries ahead of this one in the queue, and this pull request, runs the required checks on it, and squash-merges when they pass. An entry whose checks fail is dropped and the entries behind it are rebuilt without it.

That is why the branch no longer has to be up to date for GitHub to let it merge. It is not a reason to stop rebasing onto `origin/main`: the queue composes the combined tree for the first time at merge time, so a break that only appears there is found late and drops the entry along with the rebuild of everything behind it. Rebasing before a push and before a review request is still where that break is cheap to find.

`CI` therefore subscribes to `merge_group` (type `checks_requested`). Without it a queued pull request would wait for a check that never arrives until the queue's status check timeout drops it, so the trigger has to be in place before the rule is added to the ruleset.

A push to a pull request cancels the `CI` run still going for its previous commit, through the workflow's `concurrency` group. Only `pull_request` runs share a group, keyed on the pull request's ref; a merge group's run, a push to `main`, the schedule, and a manual dispatch each get a group of their own and run to completion.

## Triggers and modes

| Trigger | Host CI | Docker |
| --- | --- | --- |
| `pull_request` to main / `merge_group` / `push` to main | Only matching jobs through path filters. | Representatives of changed roles only; all targets when `docker_core` changes. |
| `schedule` (daily at 03:00 UTC) | Only `Test / Bootstrap`, `Test / Deploy`, and `Test / Upgrade`. | Every target (nightly full). |
| `workflow_dispatch` | Every job. | Select `verify` (representatives) or `full` (all targets) through `docker_mode`. |

Nightly full builds find cross-service drift that filters cannot catch. Host CI does not run nightly except **Test / Bootstrap**, **Test / Deploy**, and **Test / Upgrade**, which monitor rarely changed paths such as `compose.yaml` and `infra/deploy/compose.yaml`: the nightly run is what upgrades the previous release to a `main` whose `server/` or `apps/` changed.

## Path filters

`Detect changes` uses [dorny/paths-filter](https://github.com/dorny/paths-filter); `scripts/ci-plan-jobs.sh` turns the result into job flags and the Docker matrix.

For **every job**, changes to `.github/workflows/ci.yml` and `scripts/ci-plan-jobs.sh` force the job to run so CI changes cannot escape validation. A job also watches each shared action it runs: [`apt-install`](../actions/apt-install/action.yml), [`go-setup`](../actions/go-setup/action.yml), [`main-cache-save`](../actions/main-cache-save/action.yml) where it saves a cache, and [`pnpm-setup`](../actions/pnpm-setup/action.yml). The heavyweight filters exclude Markdown (`**/*.md`), avoiding checks triggered by README-only changes; `Lint and Format` deliberately includes it. Outside those shared rules, the main filters are:

| Job | Watched paths |
| --- | --- |
| `Lint and Format` | Every path (including documentation); oxfmt ignores unsupported and configured-ignored files. |
| `Check` | `apps/**`, `locales/**`, `packages/**`, `e2e/**`, `server/**`, `db/**`, `proto/**`, generator config, package / lock / turbo config, every TypeScript file under `scripts/` and its `tsconfig.json`, the generated code the job compares under `mobile/lib/api/gen/` and `mobile/lib/l10n/gen/`, and what generates the former: `mobile/pubspec.yaml` and `mobile/pubspec.lock`, `scripts/setup-flutter.sh`, and the Flutter setup action; and, through the separate `check_docs` filter, `docs/**`, every Markdown file, `scripts/check-docs.ts` and every module it imports, every shell script, which may hold commands a page quotes, and a deletion or a rename of any file |
| `Lint / Go` | `server/**`, `scripts/check-go-mod-tidy.sh` |
| `Lint / Rust` | `image-server/**` except its fixtures |
| `Scan / Go` | `server/**`, `scripts/check-go-vulns.sh`, `scripts/go-vulns.ts` and the `scripts/json-value.ts` it imports, and `scan.yml`, which defines the job |
| `Scan / Dependencies` | `pnpm-lock.yaml`, `mobile/pubspec.lock`, `image-server/Cargo.lock`, `osv-scanner.toml`, `scripts/check-cargo-licenses.sh`, `scripts/check-dependency-vulns.sh`, `scripts/dependency-vulns.ts` and the `scripts/json-value.ts` it imports, the root `package.json`, which pins the TOML parser the script uses, and `scan.yml`, which defines the job |
| `Test / Go` | `server/**`, `db/**`, `proto/**`, generator config, `infra/docker/opensearch/**` and `infra/docker/elasticsearch/**`, `scripts/go-test-share.sh`, `image-server/fixtures/**`, whose renditions a server test holds image delivery to, and `apps/web-admin/lib/episode-pages-upload.ts`, whose limit a server test holds to `episodeimages.MaxUploadBytes`; and, through the separate `test_go_docs` filter, the routing contract `infra/proxy/README.md`, whose allowances the server's read limits are tested against, and `server/cmd/publira/README.md`, whose tables of event types are tested against what the worker registers |
| `Test / Rust` | `image-server/**` |
| `Test / TypeScript` | apps, locales, packages, `scripts/*.ts`, `buf.gen.yaml`, which the path filter test reads, package / lock / turbo config; and, through the separate `test_ts_docs` filter, `packages/email-templates/README.md`, whose table of templates is tested against their schemas |
| `Test / Bash` | Every tracked Bash file, `scripts/dev-env.sh`, `scripts/dev-env/**`, `e2e/scripts/**`, and the root `package.json` |
| `Test / DB Migrations` | `db/**`, `sqlc.yaml` |
| `Test / Mobile`, `Test / Mobile Android` | `mobile/**`, `package.json`, `scripts/setup-flutter.sh`, the Flutter and Android setup actions |
| `Test / Mobile iOS (<part>)` | The inputs of the Xcode build: `mobile/ios/**`, `mobile/pubspec.yaml` and `mobile/pubspec.lock`, `mobile/config/**`, the app manifest and build scripts (`mobile/scripts/app_manifest.dart`, `mobile/scripts/app_manifest/**`, `mobile/scripts/build.dart`), `mobile/scripts/ios-check-app-config.sh`, `mobile/scripts/ios-build-test.sh`, `package.json`, `scripts/setup-flutter.sh`, the Flutter setup action. Dart under `mobile/lib/` is left to `Test / Mobile` and `Test / Mobile Android` |
| `Test / Mobile E2E Build`, `Test / Mobile E2E (<group>)` | mobile, E2E lifecycle scripts and the image the server runs in (`e2e/server/**`), domain proto, server, migrations/seeds, `package.json`, storage init and seed, `scripts/setup-flutter.sh`, the Flutter and Android setup actions |
| `Test / E2E` | E2E except routing, the Traefik edge configuration, web apps, email-renderer, packages, locales, server, db, the documentation's PNG screenshots under `docs/`, build inputs, storage init and seed |
| `Test / E2E Search` | The OpenSearch backend alone: `server/internal/catalogsearch/**`, `server/internal/catalogindex/**`, `server/internal/platformsearch/**`, the outbox handler, the search handlers and the `publiractl search` command, `db/query/catalog_index.sql`, `db/query/platform_search.sql`, `infra/docker/opensearch/**`, the E2E compose file, lifecycle scripts, the image the server runs in, `package.json`, Playwright configuration, the catalog search and search settings specs with `e2e/src/**` and the Platform Console's search screen, and `db/seeds/**` |
| `Test / Restore` | `db/**`, `server/**`, `infra/docker/publiractl/**`, `scripts/backup-and-restore.sh`, storage init and seed, the E2E compose file, lifecycle scripts, the image the server runs in, Playwright configuration, `e2e/tests/*.restore.spec.ts`, and `package.json`; and, through the separate `test_restore_docs` filter, the runbook `docs/en/2-deployments/9-backup-and-restore.md` |
| `Test / Bootstrap` | `compose.yaml`, db, bootstrap, apps, packages, server, `package.json`, build inputs, storage init and seed |
| `Test / Routing` | `compose.yaml`, `.devcontainer/**`, `infra/proxy/**`, `e2e/routing/**` |
| `Test / Deploy` | `infra/deploy/**`, `infra/proxy/caddy/**`, `infra/docker/**`, `.dockerignore`, its two scripts and `scripts/package-deploy.sh`, `package.json`, and `server/cmd/publiractl/**` and `server/internal/deployenv/**`, whose `.env` generator the check runs |
| `Test / Upgrade` | `db/**`, `proto/**`, `infra/deploy/**`, `infra/proxy/caddy/**`, `infra/docker/**`, `.dockerignore`, `scripts/package-deploy.sh`, `scripts/smoke-upgrade-compose.sh`, Playwright configuration, `e2e/tests/*.upgrade.spec.ts`, and `package.json`, which a release pull request changes; and, through the separate `test_upgrade_docs` filter, the page the upgrade follows, `docs/en/2-deployments/8-upgrading.md` |
| `Build` | apps, packages, server, and build inputs |
| `Docker` | The [role mapping for change detection](../../infra/docker/README.md#role-mapping-for-change-detection) |

The heavyweight-job exclusion is implemented as:

```yaml
predicate-quantifier: "some-with-excludes"
filters: |
  docs_excluded: &docs_excluded
    - '!**/*.md'
  format:
    - '**'
  check:
    - *docs_excluded
    - 'apps/**'
    …
```

**`predicate-quantifier: "some-with-excludes"` is required.** Default `some` treats the negative pattern as merely another choice, so it does not exclude Markdown. `some-with-excludes` requires at least one positive match and no negative matches. Define `&docs_excluded` once and include `*docs_excluded` in every heavyweight filter; the negative-only `docs_excluded` output is always false and is not read by `scripts/ci-plan-jobs.sh`. `format` intentionally omits it. `Check` also validates the pages under `docs/` and the links between the repository's Markdown, which a Markdown edit can break by renaming a heading and any deletion or rename can break by taking away the file a link names, so the `check_docs` filter omits `*docs_excluded` too and adds a `deleted|renamed: '**'` entry, and `scripts/ci-plan-jobs.sh` starts `Check` when either it or `check` matches. A documentation-only pull request therefore receives `Lint and Format` and `Check`, and no other job but `Test / Restore` for a change to the backup runbook, whose commands that job runs.

For `pull_request`, paths-filter obtains changed files through the GitHub API, so shallow history is sufficient. For `push` it diffs `github.event.before`..HEAD locally, and for `merge_group` it diffs the event's `base_sha`..`head_sha`, so both endpoints have to be in the local repository. `Detect changes` sets `persist-credentials: false`, so the fallback fetch cannot authenticate; on those two events, use `fetch-depth: 0` to provide the history locally:

```yaml
fetch-depth: ${{ (github.event_name == 'push' || github.event_name == 'merge_group') && '0' || '1' }}
```

Quotes around `'0'` are required: GitHub expressions treat bare `0` as falsy, which would turn the result into `1` and reproduce the failure.

The `Path filter` step runs on all three events, so a merge-group run selects its jobs from the group's changed paths instead of falling through to an empty filter result.

Separate Go, TypeScript, migration, mobile, mobile E2E, mobile iOS, E2E, E2E search, restore, bootstrap, routing, and deploy jobs prevent unrelated toolchain setup for a focused PR; `Summary` keeps the required-check count unchanged. `sqlc diff` reads schema and query files and needs no live database, so it remains in `Check`.

`Validate / buf Generated Diff` runs `buf generate` with `buf.gen.yaml` and then with `packages/api-client/buf.gen.yaml`, as `pnpm generate` does, then compares `server/internal/proto/gen/**`, `packages/api-client/src/gen/**`, `mobile/lib/api/gen/**`, and `image-server/crates/processor/src/gen/**` against the committed tree. The plugins run on the runner, at the versions the root `package.json`, `packages/api-client/package.json`, and `mobile/pubspec.yaml` pin; the last is why the job sets up Flutter. `buf.gen.yaml` sets `clean: true` so stale output is visible; when it fails, run `pnpm generate` and commit the result. CI stages before comparing so untracked generated files are included.

## Lint, migrations, and Docker

`Lint / Go` is independent from `Test / Go` so static-analysis results arrive before Testcontainers tests, and front-end-only PRs do not run it. Its rules and version are [`server/.golangci.yml`](../../server/.golangci.yml) and [`package.json`](../../package.json). Reproduce it with `pnpm lint:server`. Before golangci-lint it runs [`scripts/check-go-mod-tidy.sh`](../../scripts/check-go-mod-tidy.sh), which fails when `go mod tidy` would change `server/go.mod` or `server/go.sum`; run the same script locally, and fix a failure with `pnpm install:server`.

`Test / DB Migrations` first checks that the PR only adds files under `db/migrations/` — an applied migration is immutable, so a modified, renamed, or deleted one fails the job before Postgres is touched.

The second guard, [`scripts/check-migration-order.sh`](../../scripts/check-migration-order.sh), checks that every migration the pull request adds is numbered above the highest version already on `origin/main`. `schema_migrations` records a single version rather than the set of applied ones, so `migrate up` applies only what sorts above that number: a migration that ends up below one which merged while the pull request was open is skipped permanently on any database that already applied the newer version, and `migrate up` still reports success. Neither the round trip below nor the E2E suite can see this — the round trip starts from an empty database, where every migration is applied in order whatever its number, and the E2E stack recreates its PostgreSQL volume per run. The failure names the offending file and the version it sorts below; the fix is to renumber with `PUBLIRA_DB_MIGRATION_NAME=<name> pnpm create:migration` and move the contents across, which is a plain addition and so satisfies the append-only guard. A push to `main` is a no-op, because `origin/main` and `HEAD` are then the same commit.

Run it before pushing — a branch that has just been rebased onto a `main` carrying a newer migration is exactly when the number goes stale:

```bash
git fetch origin main && scripts/check-migration-order.sh
```

It compares against `origin/main` unless `BASE_REF` names another ref, and prints the same message CI does; under `GITHUB_ACTIONS` it emits that message as a file annotation instead.

The third guard, [`scripts/check-migration-locks.ts`](../../scripts/check-migration-locks.ts), reads the up migrations the pull request adds and fails one that adds a `CHECK` or a foreign key valid, or runs `CREATE INDEX` without `CONCURRENTLY`, on a table it does not create, unless a `-- migration-lock: <reason>` comment on the statement says why; the rule is **Adding a migration** in [`db/AGENTS.md`](../../db/AGENTS.md#adding-a-migration). The migrations already on `main` are not read. Run it before pushing with `node scripts/check-migration-locks.ts`; it takes `BASE_REF` and annotates under `GITHUB_ACTIONS` as the ordering guard does.

The job then runs against its own Postgres service and must succeed through `migrate up`, `migrate down -all`, and another `migrate up`; any failure, including a dirty database, makes `Summary` fail. Because the guards diff against `origin/main`, this job's checkout uses `fetch-depth: 0` on every event, where `Detect changes` fetches full history only on `push` and `merge_group`.

`Docker / <target>` executes the matrix from `scripts/ci-plan-jobs.sh` with the same `pnpm build:docker:web|server|publiractl|node` commands used locally, followed by `pnpm smoke:docker:web`, `pnpm smoke:docker:node`, or `pnpm smoke:docker:publiractl` where applicable. See [`infra/docker/README.md`](../../infra/docker/README.md) for role mapping, build conventions, local verification, and Docker triage.

## Vulnerability scan

`Scan / Go` runs [`scripts/check-go-vulns.sh`](../../scripts/check-go-vulns.sh), which runs `govulncheck -format json ./...` in `server/` at the version the script pins and hands the output to [`scripts/go-vulns.ts`](../../scripts/go-vulns.ts); its behaviour is covered by `scripts/go-vulns.test.ts`. Given a base commit, the script scans that commit as well, from a worktree of its own, and the job passes it the commit the change goes onto: the pull request's base, the merge group's base, or the commit before a push. Reproduce it by running the same script with `origin/main`; like `Lint / Go`, it needs the libvips headers, because loading the packages runs cgo. govulncheck reports an advisory at three levels — the module is required, one of its packages is imported, one of its vulnerable functions is called — and only the last is a finding here: it is the one the server's binaries can actually execute, so it needs no severity threshold of its own. The standard library is checked against the Go that [`go-setup`](../actions/go-setup/action.yml) installs.

The job fails on:

- a reachable finding that the base does not reach and [`server/govulncheck-ignore.json`](../../server/govulncheck-ignore.json) does not list: a module added or moved to a vulnerable version, or a vulnerable function newly called. The log names the advisory, the module and the version the build selects, the version that fixes it, and the calls from the server's code down to the vulnerable function;
- an entry whose `expires` date has passed, whether or not the finding is still reached;
- an entry without a `GO-YYYY-NNNN` `id`, a `reason`, or an `expires` date, or an `id` listed twice.

An entry that nothing reaches any more is a warning, not a failure: delete it. So is an unlisted finding the base reaches too, which is how an advisory published after its module merged shows up: the pull request did not bring it, so it is not held to it. Fix or accept such a finding in a pull request of its own. A manual run of `CI` has no base, and holds every finding to the ignore file, and so does [Weekly scan](#weekly-scan), which files what it finds on `main` as an Issue.

### Handling a finding

1. Read the advisory at the link the log gives, and the call path, to see what reaching it means for the server.
2. When a fixed version exists, move to it: `go get <module>@<version>` in `server/` and `pnpm install:server`, which works for an indirect module the same way. For `stdlib`, the fix is a Go release: `go-version` in `go-setup`, and the `golang` builder images under [`infra/docker/`](../../infra/docker/).
3. When the fix cannot land yet — no release fixes it, or the upgrade needs work of its own — accept it with an entry, and file the Issue that lifts it:

   ```json
   {
     "ignore": [
       {
         "id": "GO-YYYY-NNNN",
         "reason": "Why the finding is accepted, and the Issue that removes the entry.",
         "expires": "YYYY-MM-DD"
       }
     ]
   }
   ```

   The entry suppresses the finding through the `expires` day, in UTC, and fails the job from the next. Choose a date weeks away rather than months, so the finding is judged again while the reason is still true.

4. When an entry expires, fix the finding, or judge it again and set a new date with a reason that says what changed.

## Dependency scan

`Scan / Dependencies` runs [`scripts/check-dependency-vulns.sh`](../../scripts/check-dependency-vulns.sh), which runs the osv-scanner version pinned in [`package.json`](../../package.json) over `pnpm-lock.yaml`, `mobile/pubspec.lock`, and `image-server/Cargo.lock`, and hands its JSON output to [`scripts/dependency-vulns.ts`](../../scripts/dependency-vulns.ts); its behaviour is covered by `scripts/dependency-vulns.test.ts`. Every package version a lock file resolves is scanned, development dependencies included. Given a base commit, the script scans that commit's lock files as well, and the job passes it the commit the change goes onto: the pull request's base, the merge group's base, or the commit before a push. Reproduce it with `pnpm scan:dependencies origin/main` after `pnpm install`.

A finding is one advisory against one version of one package, and its severity is the highest CVSS base score the advisory gives, or, for an advisory with no score, GitHub's rating. The job fails on:

- a finding of high or critical severity — a score of 7.0 or more, or a `HIGH` or `CRITICAL` rating — that the base does not carry and [`osv-scanner.toml`](../../osv-scanner.toml) does not list. An advisory with neither a score nor a rating cannot be shown to be below high, and fails the same way. The log names the advisory, the package and its version, the lock file, the severity, the versions that fix it, and the advisory's page on osv.dev;
- an entry whose `ignoreUntil` date has passed, whether or not the finding is still there;
- an entry without an `id`, a `reason`, or an `ignoreUntil` date, an `id` listed twice, or a key that osv-scanner would act on but the scan does not apply.

A finding below high is printed in the log as `below high:` and passes. An entry that no finding needs any more is a warning, not a failure: delete it. So is a high finding the base carries too — the same advisory against the same package, at whatever version — which is how an advisory published after its package merged shows up: the pull request did not bring it, so it is not held to it. Fix or accept such a finding in a pull request of its own. A manual run of `CI` has no base, and holds every finding to the ignore file, and so does [Weekly scan](#weekly-scan), which files what it finds on `main` as an Issue.

### Handling a dependency finding

1. Read the advisory at the link the log gives, and find what pulls the package in: `pnpm why <package> --recursive` for an npm package, `dart pub deps` in `mobile/` for a pub package, `cargo tree --invert <crate>` in `image-server/` for a crate.
2. When a fixed version exists, move to it. Raise the dependency that pulls the vulnerable version in; when no release of it allows the fixed version yet, pin the fixed version for the npm package with an `overrides` entry in [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml), or with `dependency_overrides` in [`mobile/pubspec.yaml`](../../mobile/pubspec.yaml) for a pub package; for a crate, `cargo update --precise <version> <crate>` in `image-server/` moves the lock file alone.
3. When the fix cannot land yet — no release fixes it, or the upgrade needs work of its own — accept it with an entry, and file the Issue that lifts it:

   ```toml
   [[IgnoredVulns]]
   id = "GHSA-xxxx-xxxx-xxxx"
   ignoreUntil = YYYY-MM-DD
   reason = "Which package carries it, why it is accepted, and the Issue that removes the entry."
   ```

   The `id` is the advisory as the log names it, or any of its aliases, and the entry accepts it for every package it is reported against. `ignoreUntil` is a bare TOML date, not a quoted string. The entry suppresses the finding through that day, in UTC, and fails the job from the next. Choose a date weeks away rather than months, so the finding is judged again while the reason is still true.

4. When an entry expires, fix the finding, or judge it again and set a new date with a reason that says what changed.

### Crate licenses

The job then runs [`scripts/check-cargo-licenses.sh`](../../scripts/check-cargo-licenses.sh), which fails when a crate in `image-server/Cargo.lock` offers none of the licenses the script allows, or has none on record. Reproduce it with `pnpm scan:cargo-licenses`. Replace the crate, or add its license to the script when it can be distributed as part of an Apache-2.0 program. The native libraries the crates compile are outside the lock file, and [`image-server/README.md`](../../image-server/README.md#native-libraries) lists them.

## Flutter SDK setup

`Test / Mobile`, `Test / Mobile Android`, `Test / Mobile E2E (<group>)`, and `Test / Mobile iOS (<part>)` set Flutter up through the [`flutter-setup`](../actions/flutter-setup/action.yml) action, which restores the SDK from its cache or installs it with [`scripts/setup-flutter.sh`](../../scripts/setup-flutter.sh). The version is `FLUTTER_VERSION` in the `env` block of [`ci.yml`](./ci.yml), the single source of truth for it, and `FLUTTER_COMMIT` beside it, `<tag>@<commit>`, is the commit that tag names: the script refuses a clone, or a checkout restored from the cache, at any other commit. The script reads `FLUTTER_VERSION`, `FLUTTER_COMMIT`, `FLUTTER_ROOT`, `PUBLIRA_FLUTTER_PRECACHE`, `GITHUB_TOKEN`, and `GITHUB_PATH` from the environment, so it installs the same pinned SDK on a workstation as it does on a runner.

## Failure triage

1. Identify the failing `CI` job. A failed **`Summary`** means a dependency is `failure` or `cancelled`; its log reports `Job failed: <name>`.
2. Reproduce locally:

   | Job | Local command |
   | --- | --- |
   | `Lint and Format` | `pnpm check` and `pnpm reader-parity:check` |
   | `Check` | `pnpm locales:check`, `pnpm sqlc diff`, `pnpm proto:lint`, `pnpm buf generate` / generated diff, `pnpm proto:check`, `pnpm docs:check` (the pages under `docs/<locale>/`, the translations against `docs/en/`, and the links from them and between the repository's Markdown to a file and a heading), and `pnpm typecheck`, or `pnpm typecheck:scripts` for `scripts/` alone |
   | `Scan / Go` | `scripts/check-go-vulns.sh origin/main`, or `scripts/check-go-vulns.sh` for every finding regardless of the base |
   | `Lint / Rust` | `pnpm lint:image-server` |
   | `Scan / Dependencies` | `pnpm scan:dependencies origin/main`, or omit the base to report every finding, and `pnpm scan:cargo-licenses` |
   | `Test / Rust (<arch>)` | `pnpm test:image-server`, on a machine of that architecture |
   | `Test / Go (<share>, PostgreSQL <major>)` | `pnpm test:server:short` then `pnpm test:server`, or one share alone with `go test -count=1 $(../scripts/go-test-share.sh <share>)` in `server/`; on PostgreSQL 19, with `PUBLIRA_TEST_POSTGRES_IMAGE` set to `postgres:<postgres-version>` of the entry and `--postgres` after the share |
   | `Test / TypeScript` | `pnpm test` and `pnpm test:scripts` |
   | `Test / Bash` | `shellcheck --external-sources --source-path=SCRIPTDIR --severity=warning $(git ls-files '*.sh')`, `shfmt -i 2 -ci -sr -d $(git ls-files '*.sh')`, `pnpm test:dev-env`, `pnpm test:e2e:lib`, and `pnpm test:mobile:device-ports` |
   | `Test / DB Migrations (PostgreSQL <major>)` | `pnpm reset:db`, against a database of that major; use `pnpm rollback:db` for down only. `scripts/check-migration-order.sh` reproduces the ordering guard and `node scripts/check-migration-locks.ts` the lock guard; an append-only failure is not reproduced locally — restore the migration and add a new one instead |
   | `Test / Mobile` | `pnpm install:mobile` then `pnpm check:mobile`, then `git status --porcelain -- mobile`, which must print nothing |
   | `Test / Mobile Android` | `PUBLIRA_MOBILE_MANIFEST=mobile/config/app.example.yaml PUBLIRA_MOBILE_BUILD_TARGET=apk pnpm build:mobile` with an upload key in `PUBLIRA_ANDROID_KEYSTORE` and the variables beside it |
   | `Test / Mobile E2E Build` | `pnpm build:server` |
   | `Test / Mobile E2E (device)` | `PUBLIRA_LIVE_API=false pnpm test:mobile:integration`, with an emulator booted and no stack |
   | `Test / Mobile E2E (live)` | `pnpm e2e:mobile --plain-name 'live public API'` |
   | `Test / Mobile iOS (<part>)` | `pnpm install:mobile` then `PUBLIRA_MOBILE_IOS_TEST_PART=<part> pnpm test:mobile:ios-build`, on a Mac with Xcode, or every part with `pnpm test:mobile:ios-build` |
   | `Test / E2E Build` | `pnpm build:e2e` |
   | `Test / E2E (<group> <shard>)` | `PUBLIRA_E2E_GROUP=<group> pnpm e2e --shard=<shard>` |
   | `Test / E2E (tracing 1/1)` | `pnpm e2e:tracing` |
   | `Test / E2E Search` | `pnpm e2e:search` |
   | `Test / Restore (PostgreSQL <major>)` | `pnpm e2e:restore`, with `PUBLIRA_TEST_POSTGRES_IMAGE` set to `postgres:<postgres-version>` of the PostgreSQL 19 entry; or `pnpm build:e2e`, `pnpm build:docker:publiractl`, and `bash scripts/backup-and-restore.sh` |
   | `Test / Bootstrap (PostgreSQL <major>)` | `pnpm e2e:bootstrap`, with `PUBLIRA_TEST_POSTGRES_IMAGE` set as for `Test / Restore` (`PUBLIRA_BOOTSTRAP_SKIP_DEV=1` if `pnpm dev:all` cannot stop) |
   | `Test / Routing` | `pnpm e2e:routing` |
   | `Test / Deploy` | `pnpm check:deploy`, then `pnpm verify:docker:full` and `pnpm smoke:deploy` |
   | `Test / Upgrade` | `pnpm verify:docker:full`, then `pnpm smoke:upgrade` |
   | `Build` | `pnpm build` / `pnpm build:server` |
   | `Docker / <target>` | The exact CI `pnpm build:docker:…` line, or `pnpm verify:docker` |

3. For CI-only failures, consider runner architecture / Buildx differences, stale caches (rerun CI or use local `docker builder prune`), and missed path filters (use `workflow_dispatch`, Docker `full`, or nightly results).

## CI change checklist

- [ ] Added or renamed jobs in `Summary` `needs` and aggregation loop (environment and display name)
- [ ] Updated `scripts/ci-plan-jobs.sh` flags, output, and `workflow_dispatch` branch for a new path filter
- [ ] Set `timeout-minutes` on every new job, at about two to three times its usual duration on `main`, so a job that hangs does not hold its runner and the merge queue for GitHub's default of 360 minutes; a job that calls a reusable workflow cannot take one, so the jobs of that workflow set it
- [ ] Set `retention-days` on every new `actions/upload-artifact` step: 1 for a build another job of the same run downloads, 7 for logs and reports someone reads
- [ ] Added `- *docs_excluded` to every new heavyweight filter
- [ ] Updated the Jobs and Path filters tables in this document
- [ ] Confirmed that a `Detect changes` checkout change still resolves the base locally on `push` and `merge_group` (the `fetch-depth` / `persist-credentials` combination)
- [ ] Kept `merge_group` on the `on:` block and on the `Path filter` step — the merge queue on `main` requires `Summary` on merge-group commits
- [ ] Kept the `concurrency` group keyed on the run ID for every event but `pull_request`, so a merge group's run or a push to `main` is never cancelled
- [ ] Confirmed that `Summary` remains the required branch-ruleset check after changing a displayed job name
- [ ] Updated `verify:docker:full` in the root `package.json`, the full Docker matrix in `scripts/ci-plan-jobs.sh`, and the image matrix in `release-images.yml` when adding a Docker target
