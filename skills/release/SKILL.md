---
name: release
description: Cut a Publira release, from choosing its version to checking the published Release. Use when asked to cut, tag, ship, or publish a release, to choose or bump the next version, to open the `chore(release): vX.Y.Z` pull request, to push a `v` tag, or to recover a release whose `Release notes` run was refused or failed. Decides between a minor and a patch release from the pull requests merged since the previous release tag and the rules in docs/en/2-deployments/10-releases.md, checks the preconditions, makes the release commit with scripts/release/release-version.ts, tags the commit that merges it, watches Check version, Images, and Publish release, and verifies the tag, the prerelease flag, the Upgrade notes, every image pulled signed out with its attestations and a signature that verifies, and the Compose install archive and its signature attached to the Release, then publishes the draft security advisories that the maintainer's release plan puts in the release, once scripts/release/advisory-fixes.ts shows the plan left out none that are fixed.
---

# Cut a Release

A release is a Git tag `vMAJOR.MINOR.PATCH` on the commit that merges a release pull request. Pushing the tag starts the `Release notes` workflow, which checks the version, pushes the images, and publishes the GitHub Release; nothing else in the release is done by hand. What a release number promises an operator is stated in [`docs/en/2-deployments/10-releases.md`](../../docs/en/2-deployments/10-releases.md), and what each job does and refuses is stated under **Release notes** in [`.github/workflows/README.md`](../../.github/workflows/README.md#release-notes). Read both before starting; this skill is the order in which they are acted on.

A pushed tag publishes images to `ghcr.io` and a Release that operators and the website read, and neither is taken back cleanly. Every step before the tag push can be redone; check everything there. The tag itself is never deleted or moved once pushed, not even when its run published nothing: releases are immutable, so a release that goes wrong after its tag is pushed is replaced by the next patch release, as [Replace a release the tag push did not publish](#replace-a-release-the-tag-push-did-not-publish) describes.

## 1. Find the previous release

Work from a fresh `origin/main`, never from a local branch:

```bash
git fetch origin --tags
previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*' --exclude '*-*' origin/main)
echo "$previous"
```

This is the release the workflow will write the notes from, and the one the version is chosen against. For a prerelease, drop `--exclude '*-*'`: a prerelease's notes run from the nearest tag of either kind, so an `rc.2` starts from `rc.1`.

## 2. Choose the version

A version the user named is the one to cut, but it is still held to the rules below; stop and say so if it breaks them rather than cutting it.

Otherwise, choose it from what has merged since `$previous`. List the pull requests and preview the Upgrade notes the release will open with, using the same renderer the workflow runs:

```bash
git log --format=%s "$previous"..origin/main
git log --format=%s "$previous"..origin/main | sed -nE 's/.*\(#([0-9]+)\)$/\1/p' |
  while read -r n; do gh pr view "$n" --json number,title,body; done |
  jq -s --arg previousTag "$previous" '{pulls: ., previousTag: $previousTag}' |
  node scripts/release/upgrade-notes.ts render
```

`main` is squash-merged through its queue, so every commit subject ends in `(#N)`; a commit without one reached `main` some other way, and its change has to be judged from its diff.

Which draft security advisories the release publishes is decided by the release plan the maintainer hands to whoever cuts the release, not by a script. Read which advisories the plan puts in this release, then list the draft advisories and how far each has got at the commit the release is cut from:

```bash
node scripts/release/advisory-fixes.ts origin/main
```

The list checks the plan; it does not choose. An advisory is under **Fixed** when every pull request recorded on it is merged into that commit, and under **In progress** while any of them is open — a stack whose top layer is still open is fixed by the release that carries that layer. Hold the plan against it:

- An advisory under **Fixed** that the plan does not mention was left out of it: stop and ask the maintainer which release publishes it. One the plan keeps for a later release stays a draft until then, whatever the list says.
- An advisory the plan puts in this release that is not under **Fixed** still has a fix to land: stop and say which pull request it waits on.
- With no plan handed over, ask for one when the list has anything under **Fixed**, rather than publishing the list.

Then read the description of every advisory the release will publish:

```bash
gh api repos/publira/publira/security-advisories/<GHSA-ID> --jq .description
```

Publishing makes the description public, so it must not name another advisory that this release does not publish, or describe how to reach one. When one does, tell the maintainer before going on: landing the other advisory's fix first, so that this release publishes both, is the first choice, and rewording the passage when the advisory is published, in step 8, is the fallback.

The pull requests of a fix are among those listed above and are weighed like any other: their Upgrade notes count toward the version, and being a security fix makes a release neither larger nor smaller. The list is taken again at the commit that is tagged, in step 5.

Then look at the diff for the changes that may break an install, or the release before:

```bash
git diff --name-status "$previous"..origin/main -- infra/proxy/README.md docs/en/2-deployments/4-edge/index.md server/internal/dbroles/dbroles.go infra/deploy/compose.yaml
git diff "$previous"..origin/main -- 'db/migrations/*.up.sql' | grep -inE '^\+.*\b(drop|rename)\b'
git diff "$previous"..origin/main -- 'db/migrations/*.up.sql' | grep -inE '^\+.*\b(add column|create policy)\b'
```

The first command lists the files where a change that breaks an install shows: the routing contract and **What the edge has to do** on the Edge page, the roles, and the Compose services. A file in that list is where to look, not a verdict: read its diff with `git diff "$previous"..origin/main -- <file>` and judge each change on the test below. The sample proxy configurations under `infra/proxy/` are left out on purpose: an operator rewrites a sample for their own edge, so a change to one alone asks nothing, and a sample that starts doing something new comes with a change to the contract. The second lists every line an up migration adds that drops or renames something. A migration that only adds a table, a column, or an index prints nothing there and, unless the third command catches it, leaves the release before working; each line it does print is judged on whether the release before reads what it removes. A `DROP DEFAULT` on a column the same migration adds, a constraint dropped to be recreated, and anything the previous release no longer reads are fine. A dropped or renamed table, column, type, or function that the previous release's queries name is not: every release works beside the one before it, as [Two releases side by side](../../docs/en/2-deployments/10-releases.md#two-releases-side-by-side) promises, and no version number makes up for breaking that. Stop and tell the user which pull request did it rather than cutting any release. The third lists every column and policy an up migration adds, for the read side of the same promise: a column that a new policy or the new queries use to hide rows from readers, such as a state that keeps a row unseen until a later time, is one the release before does not name, so its queries show those rows while it is still serving. Such a column is fine when a `RESTRICTIVE` policy for the readers' role hides the rows from every query that role runs, the release before's included, or when the release before already reads the column, which `git grep <column> "$previous" -- db/query` shows. Otherwise stop the same way. Run `scripts/check-proto-compat.sh` too, and stop the same way when it fails.

A change breaks an install when an install running `$previous` stops working once it is upgraded the way [Upgrading](../../docs/en/2-deployments/8-upgrading.md) describes, as **Changes that break an install** in [`10-releases.md`](../../docs/en/2-deployments/10-releases.md#changes-that-break-an-install) states with its examples. Neither a file in the first diff nor a note in the previewed Upgrade notes decides that by itself; each is judged on that test:

- A change to `dbroles.go` breaks an install when it adds a role, since `db roles` then stops for a password the operator has not passed. A change to the grants does not: every upgrade runs `db roles`, which brings them to what the new release defines.
- A change to the two edge files breaks an install when something `$previous` already serves needs the edge to do something new, such as a path it uses routed to another process. A rewording, a description of a sample, and a requirement only a new capability has, with everything `$previous` serves working without it, do not.
- A service, a secret, or a volume added to `compose.yaml` breaks an install when something `$previous` already serves needs it.
- A note in the Upgrade notes breaks an install when it names an environment variable a process now requires, renames, or no longer reads, a new role, a change to what the edge has to do or a process the install has to run that something `$previous` serves depends on, a migration that keeps a busy table from being written while it runs, or a search index to rebuild. A note that only says what a new capability asks of the operator before it is used, or that a migration builds an index `CONCURRENTLY`, validates a constraint added `NOT VALID`, or adds a worker queue only a new capability uses, does not.

Then choose the version:

- **A major release** (`X+1.0.0`) when something breaks an install.
- **A minor release** (`X.Y+1.0`) when nothing does, but a pull request adds a capability (a `feat`) or `git diff --name-status "$previous"..origin/main -- db/migrations` lists anything.
- **A patch release** (`X.Y.Z+1`) otherwise: fixes, dependency updates, and changes no install sees.

Before `1.0.0`, the minor number takes the place of the major one: a minor release when something breaks an install, and a patch release otherwise, a `feat` and a migration that only adds included.

A patch release also needs `$previous` to be the newest minor release, since only that one receives fixes. The repository has no maintenance branches, so do not invent one to ship a patch around a change that makes the release a larger one. When a fix is urgent and `main` already carries such a change, say so to the user and let them decide.

**A prerelease** (`X.Y.Z-rc.N`) is cut only when the user asks for one, to try a release before it is out. It gets a release commit and a pull request of its own, exactly like a release, and the release it previews gets another one later. The workflow marks it as a prerelease from the hyphen in the tag.

`1.0.0` itself is cut only when the user asks for it.

## 3. Check the preconditions

Do not open the release pull request until all of these hold:

- **`main` is green.** The latest `CI` run of `main` is a success on the commit you are releasing from, not in progress and not failed:

  ```bash
  gh run list --workflow ci.yml --branch main --event push --limit 1 --json headSha,status,conclusion
  git rev-parse origin/main
  ```

- **Nothing the release waits on is open.** First read the open milestones. What each one covers is stated only in its description on GitHub, as the `organize-github-issues` skill says, so judge from the descriptions rather than from a name:

  ```bash
  gh api --paginate 'repos/publira/publira/milestones?state=open&per_page=100' --jq '.[] | "\(.title)\t\(.description)"'
  ```

  When one of them describes itself as this release, as `1.0.0`'s does, every open Issue in it holds the release:

  ```bash
  gh issue list --milestone "<that milestone's title>" --state open --limit 1000
  ```

  Otherwise no milestone is this release's own, so none is listed: a milestone that spans many releases holds hundreds of Issues this one does not wait on, and a closed one prints nothing whether or not anything is open. An open Issue holds the release only when the release waits on it: the user or the Issue that asked for the release names it, a fix is half-landed (a stacked pull request whose lower layer is on `main` while the layer above is still open), or the documentation does not yet describe a behaviour the release changes. Read the Issue that asked for the release, if one did, and the Issues still blocking it:

  ```bash
  gh issue view <number>
  gh api 'repos/publira/publira/issues/<number>/dependencies/blocked_by' --jq '.[] | select(.state == "open") | "#\(.number) \(.title)"'
  ```

  Then list the open Issues blocked by an Issue that a pull request since `$previous` closes. The layer above a landed lower layer is among them, since each layer closes its own Issue and the upper one is blocked by the lower:

  ```bash
  git log --format=%s "$previous"..origin/main | sed -nE 's/.*\(#([0-9]+)\)$/\1/p' |
    while read -r n; do gh pr view "$n" --json closingIssuesReferences --jq '.closingIssuesReferences[].number'; done |
    while read -r i; do gh api "repos/publira/publira/issues/$i/dependencies/blocking" --jq '.[] | select(.state == "open") | "#\(.number) \(.title)"'; done |
    sort -u
  ```

  Each of these is a candidate, not yet a reason to wait: one holds the release when it meets one of the conditions above, and an Issue that only builds on what landed does not. Report each one that holds and stop until it lands or the user releases without it.

Then look for compatibility measures whose time is up. A migration that keeps something only for the release before it, such as a trigger, a default, or an old column, says in its comment that the release after this one drops it, and nothing else reminds anyone to. List those promises:

```bash
awk 'FNR == 1 { previous = "" }
  { line = $(0); sub(/^ *-- ?/, "", line) }
  tolower(previous " " line) ~ /release after this one/ && tolower(previous) !~ /release after this one/ { print FILENAME ":" FNR ": " previous " " line }
  { previous = line }' db/migrations/*.up.sql
```

The parentheses in `$(0)` stay: Claude Code replaces a `$` directly followed by a digit in a skill's text with an argument the skill was invoked with, and `awk` runs the replaced program without an error and lists nothing.

A line stays in the list after its clean-up, because migrations are append-only, so for each one read the migration's comment for what it promises to drop, and look for it in the later migrations with `git grep`. One that is still there is due when the migration that promised it is in `$previous` (`git cat-file -e "$previous:<file>"`), and an open Issue has to carry it: search for one, and file it with the `organize-github-issues` skill when there is none. A clean-up that is due does not hold the release, since leaving the measure in place breaks nothing; report each with its Issue.

## 4. Make the release commit and open its pull request

The release commit sets `version` in every tracked `package.json` to the bare number, without the `v`, and changes nothing else. Branch from `origin/main`:

```bash
git switch -c release/vX.Y.Z origin/main
node scripts/release/release-version.ts set X.Y.Z
node scripts/release/release-version.ts check X.Y.Z
git add -- package.json '*/package.json'
git diff --staged
git commit --allow-empty -m "chore(release): vX.Y.Z" --trailer "Assisted-by: <AGENT_NAME>:<MODEL_VERSION>"
```

Stage the manifests by path and never commit with `-a`: `git switch` carries any tracked edit already in the checkout onto the new branch, and `-a` would put it into the tagged release. Read `git diff --staged` before committing; it holds nothing but the `version` line of each `package.json`. If it holds anything else, the checkout had edits of its own, so stop and cut the release from a clean worktree instead (`git worktree add -b release/vX.Y.Z <path> origin/main`). `--allow-empty` is there for a release whose files already carry the number: it still gets its commit and its pull request, so the tag always goes on the commit that merges a release pull request.

Open the pull request with the `create-pr` skill, titled `chore(release): vX.Y.Z`. In its Summary, say why the release is a minor or a patch release, naming what decided it, so the reviewer can check the choice before the tag exists. Its own Upgrade notes are `None.`, since the release's notes are collected from the pull requests it carries, and its How to Test is `node scripts/release/release-version.ts check X.Y.Z`. Use `Fixes #N` when an Issue asked for this release.

The release commit changes `package.json`, so the pull request's `CI` run includes `Test / Upgrade`: it installs the previous release from the archive and the images that release published, upgrades it to this commit's images the way [Upgrading](../../docs/en/2-deployments/8-upgrading.md) describes while it keeps serving, goes back to the previous release from the backup, and checks the records at every step (`scripts/smoke-upgrade-compose.sh`). Report that job's result with the URL of its run, which is what the maintainer's release plan records as the rolling upgrade from the previous release; a failure holds the release as any failed check does.

The pull request merges through the queue like any other, and whoever is carrying the release through puts it there rather than waiting for someone else to. Once it is approved and its checks have passed, add it to the merge queue, never merging it directly. The asynchronous merge API queues a pull request whether or not it is a layer of a stack, so it is the same call that queues the top of a stack, and `gh pr merge`, which the `create-pr` skill rules out where a merge queue guards `main`, is not used here either:

```bash
gh api --method PUT repos/publira/publira/pulls/<number>/merge-async \
  -f merge_action=merge_queue -f sha="$(gh pr view <number> --json headRefOid --jq .headRefOid)"
```

Then wait until it is merged:

```bash
gh pr view <number> --json state,mergeCommit --jq '.state, .mergeCommit.oid'
```

## 5. Tag the merge commit and push the tag

Tag the commit that merged the release pull request — the `mergeCommit` above, not whatever `main` points at by the time you tag — with the version behind a `v`:

```bash
git fetch origin
git tag -a vX.Y.Z -m vX.Y.Z <merge commit>
git push origin vX.Y.Z
```

Before pushing the tag, list the advisories at the commit it is on:

```bash
node scripts/release/advisory-fixes.ts <merge commit>
```

Hold it against the plan again, as in step 2: every advisory the plan puts in this release is under **Fixed**, and nothing under **Fixed** is missing from the plan. A pull request that merged after step 2 and before the release pull request can have completed a fix; when the list names an advisory step 2 did not, ask the maintainer about it as in step 2, and read that pull request's Upgrade notes before tagging, stopping when they change the version.

Only a repository administrator can push a `v` tag; anyone else's push is rejected by the `release tags` tag ruleset, so ask one to push it. A tag without the `v` starts nothing. Do not create the GitHub Release by hand, before or after: the workflow creates it once the images are pushed, and a Release that already exists has its notes replaced.

## 6. Watch the run

```bash
gh run list --workflow release-notes.yml --branch vX.Y.Z --limit 1 --json databaseId,status,conclusion
gh run watch <run id> --exit-status
```

The jobs run in order — `Check version`, then `Images` (one `Images / Build / <name> (<arch>)` per image and architecture, then `Images / Scan`, then `Images / Publish`), with `Write notes` running beside `Images`, then `Publish release` — and each one starts only once the ones before it succeed.

### When `Check version` refuses the tag

Its log names the tagged commit when `main` does not contain it, or each `package.json` that does not carry the version. Nothing was pushed to `ghcr.io` and no Release exists, but the tag stays where it is. Usually the tag is on the wrong commit; otherwise the release pull request did not set the version. Either way the release ships under the next patch version, as [Replace a release the tag push did not publish](#replace-a-release-the-tag-push-did-not-publish) describes.

### When `Images` or `Publish release` fails

Read the failed job's log, and re-run only the failed jobs, which resumes from where it stopped and publishes the Release once the images are in:

```bash
gh run rerun <run id> --failed
```

`Images / Publish` names each package it cannot read signed out. A package a workflow creates for the first time can start out private, and `GITHUB_TOKEN` cannot change that: ask an organization owner to make each named package public under its **Package settings**, and re-run the failed jobs once they have. It also names an image that lacks an attestation manifest for a platform, or whose signature does not verify against `release-images.yml` at the tag; read the log of the build or of `Sign the multi-architecture images` for why.

### When `Images / Scan` holds the release

Its log names each image, platform, advisory, and layer with a critical finding in the layers `infra/docker/` adds. Re-running only the failed jobs scans the same images again, which passes only if the advisory database changed. **Handling a finding** under [Image scan](../../.github/workflows/README.md#image-scan) says what to do about one:

- A Debian package whose fix the Debian release now carries: re-run every job, `gh run rerun <run id>` without `--failed`, which builds the images again from the same commit.
- A fix or an ignore entry that has to land in a pull request: no Release exists, and the release ships under the next patch version once the pull request merges, as [Replace a release the tag push did not publish](#replace-a-release-the-tag-push-did-not-publish) describes.

A Release found wrong after it is published is fixed by the next release as well.

### Replace a release the tag push did not publish

A tag that published no Release still spends its version, so the release it was meant to be ships as the next patch version (`X.Y.Z+1`), unless what has merged since makes it larger by step 2. Once whatever the release waits on has merged, go through steps 4 to 7 again with that version: a release pull request of its own, setting the new number, and a tag on the commit that merges it.

The workflow writes the new Release's notes from the nearest release tag it descends from, which is the unpublished one whenever `main` contains it, so its Upgrade notes and list of changes start there and miss every pull request between the last published release and that tag. Once the Release is published, rewrite its body to cover the whole range, the way `Write notes` and `Publish release` would have written it from the last published release:

```bash
published=<the last release that published a Release>
git log --format=%s "$published"..vX.Y.Z | sed -nE 's/.*\(#([0-9]+)\)$/\1/p' |
  while read -r n; do gh pr view "$n" --json number,title,body; done |
  jq -s --arg previousTag "$published" '{pulls: ., previousTag: $previousTag}' |
  node scripts/release/upgrade-notes.ts render > /tmp/notes.md
{ echo; gh api --method POST repos/publira/publira/releases/generate-notes \
  -f tag_name=vX.Y.Z -f previous_tag_name="$published" --jq .body; } >> /tmp/notes.md
```

Read `/tmp/notes.md`, then write it with `gh release edit vX.Y.Z --notes-file /tmp/notes.md`, and check the Release against it in step 7 rather than against the preview from step 2.

## 7. Check the published Release

```bash
gh release view vX.Y.Z --json tagName,isPrerelease,isDraft,url,body
```

- `tagName` is `vX.Y.Z`, and `isPrerelease` is `true` exactly when the tag carries a hyphen.
- The body opens with **Upgrade notes** matching the preview from step 2, followed by the list of pull requests since `$previous` (or a comparison link when the list does not fit). The first release has no list.
- Every image is pullable signed out under the bare version, for both architectures, with an attestation manifest for each, and verifies against the workflow that pushed it, the way [Verify a release](../../docs/en/2-deployments/10-releases.md#verify-a-release) has an operator check it. Install [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) if it is missing; the empty `DOCKER_CONFIG` keeps it from reading the registry with stored credentials:

  ```bash
  version=X.Y.Z
  for name in publira publiractl web-storefront web-admin web-platform email-renderer image-processor; do
    token=$(curl -fsS "https://ghcr.io/token?scope=repository:publira/$name:pull" | jq -r .token)
    curl -fsS -H "Authorization: Bearer $token" -H 'Accept: application/vnd.oci.image.index.v1+json' \
      "https://ghcr.io/v2/publira/$name/manifests/$version" |
      jq -r --arg name "$name" '[.manifests[] | select(.annotations."vnd.docker.reference.type" == "attestation-manifest")] as $attestations
        | "\($name): " + ([.manifests[] | select(.annotations."vnd.docker.reference.type" != "attestation-manifest") | .platform | "\(.os)/\(.architecture)"] | join(", "))
          + ", \($attestations | length) attestation manifests"'
    DOCKER_CONFIG="$(mktemp -d)" cosign verify "ghcr.io/publira/$name:$version" \
      --certificate-identity "https://github.com/publira/publira/.github/workflows/release-images.yml@refs/tags/v$version" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com > /dev/null 2>&1 &&
      echo "$name: signed" || echo "$name: NOT VERIFIED"
  done
  ```

  Each image prints `linux/amd64, linux/arm64, 2 attestation manifests` and then `signed`. A failed request is an image an operator cannot pull, and `NOT VERIFIED` is one whose signature fails; rerun that `cosign verify` without the redirection to read why.

- The Compose install is attached and downloads signed out, the way [Docker Compose](../../docs/en/2-deployments/3-docker-compose.md#download-the-compose-file) has an operator fetch it:

  ```bash
  version=X.Y.Z
  curl -fsSL "https://github.com/publira/publira/releases/download/v$version/publira-deploy-$version.tar.gz" -o "/tmp/publira-deploy-$version.tar.gz"
  curl -fsSL "https://github.com/publira/publira/releases/download/v$version/publira-deploy-$version.tar.gz.sigstore.json" -o "/tmp/publira-deploy-$version.tar.gz.sigstore.json"
  cosign verify-blob "/tmp/publira-deploy-$version.tar.gz" \
    --bundle "/tmp/publira-deploy-$version.tar.gz.sigstore.json" \
    --certificate-identity "https://github.com/publira/publira/.github/workflows/release-notes.yml@refs/tags/v$version" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com
  tar -tvzf "/tmp/publira-deploy-$version.tar.gz"
  tar -xzOf "/tmp/publira-deploy-$version.tar.gz" "publira-deploy-$version/.env.example" | grep '^PUBLIRA_IMAGE_TAG='
  ```

  The listing is one directory, `publira-deploy-X.Y.Z/`, holding `compose.yaml`, `.env.example`, `Caddyfile` as a regular file (`-rw`, not `lrwx`), and `README.md`, and the last line is `PUBLIRA_IMAGE_TAG=X.Y.Z`; `cosign verify-blob` prints `Verified OK` before the listing. A failed download is an archive or a signature missing from the Release: re-run `Publish release`, which attaches both.

## 8. Publish the advisories the release fixes

Once the Release is published, publish each advisory the release plan puts in this release, which step 5 found under **Fixed** at the tag. Read its description first: publishing makes it public, so it must not name another advisory still in draft or describe how to reach one. Step 2 settles such a passage before the release when it can; one still there now is reworded before publishing.

Then set the version that fixes it on every package it lists, and replace its **How to land the fix** section, which is about the work rather than the fix, with `### Patches` naming the release:

```bash
version=X.Y.Z
ghsa=GHSA-xxxx-xxxx-xxxx
gh api "repos/publira/publira/security-advisories/$ghsa" |
  jq --arg version "$version" '{
    description: (.description | sub("### How to land the fix\n(?:.|\n)*?(?=\n### |\\z)";
      "### Patches\n\nFixed in [v\($version)](https://github.com/publira/publira/releases/tag/v\($version)). Upgrade to v\($version) or later.")),
    vulnerabilities: [.vulnerabilities[] | .patched_versions = $version]
  }' > "/tmp/$ghsa.json"
jq -r '.description, .vulnerabilities' "/tmp/$ghsa.json"
```

Read the output: the description ends in the new `### Patches` section with no **How to land the fix** left, and each `vulnerable_version_range` reaches `$previous` (`<= 0.7.6` for a release after `v0.7.6`). A range written before a release that did not fix the advisory still ends at an older one; edit the file to end it at `$previous`. Then write it and publish the advisory:

```bash
gh api --method PATCH "repos/publira/publira/security-advisories/$ghsa" --input "/tmp/$ghsa.json"
gh api --method PATCH "repos/publira/publira/security-advisories/$ghsa" -f state=published
```

Last, open the Release notes with a `## Security` section listing every advisory published, above **Upgrade notes**, and keep the rest of the notes as the workflow wrote them:

```bash
gh release view vX.Y.Z --json body --jq .body > /tmp/notes.md
```

```markdown
## Security

This release fixes N vulnerabilities. Every install running $previous or earlier should upgrade.

- [GHSA-xxxx-xxxx-xxxx](https://github.com/publira/publira/security/advisories/GHSA-xxxx-xxxx-xxxx) (low): The advisory's summary.
```

Each line takes the advisory's `severity` and `summary`. Write the section at the top of `/tmp/notes.md`, then `gh release edit vX.Y.Z --notes-file /tmp/notes.md`. A release that fixes no advisory gets no such section.

Report the Release URL, the version and why it was chosen, the release pull request, the advisories published, and any job that had to be re-run and why.
