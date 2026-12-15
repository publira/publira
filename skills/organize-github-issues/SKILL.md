---
name: organize-github-issues
description: Create, triage, audit, or reorganize GitHub Issues using consistent titles, issue types, Issue fields, labels, milestones, epics, Sub-issues, dependency Relationships, assignees, and statuses. Use when an agent must create Issues, normalize an existing backlog including closed Issues, remove redundant metadata, estimate Priority or Effort, build an issue hierarchy, mark an Issue that waits for a release (`waiting-for-release`), start or stop work on an Issue (assigning it, setting its status to In progress, opening the pull request that closes it, and answering that pull request's review), or make GitHub work tracking easier to search and maintain.
---

# Organize GitHub Issues

Use GitHub's structured metadata for classification and planning. Keep titles focused on the work itself and keep each metadata dimension in exactly one place.

## Start with repository policy

1. Read the repository's `AGENTS.md` files and Issue templates.
2. Inspect the repository's existing language, terminology, types, fields, labels, and hierarchy.
3. Run `gh auth status` and identify the repository with `gh repo view`.
4. Check `gh` help and current official GitHub documentation before relying on newer Issue features. Prefer dedicated `gh issue` commands, then read [references/github-api.md](references/github-api.md) to select an API fallback only for unsupported operations such as Issue field values.
5. Inventory open and closed Issues when the user requests repository-wide normalization.

Do not mutate GitHub while still discovering the taxonomy. Establish a mapping first, preserve unrelated metadata, and make changes idempotently.

## Write in English

Write every Issue in English — the title and the body — whatever language the conversation that produced it was held in, and keep it English when you retitle or rewrite it later. An Issue is read outside the session that created it, from a search result or a link, by contributors who were never part of that conversation.

Rewriting a body that was filed in another language is a substantive repair rather than the cosmetic uniformity warned against under **Normalize a backlog**: keep what the prose says, and change only the language it says it in. Identifiers, product names, API names, paths, environment variable names, and quoted output are never translated in either direction, and a quoted log line, error message, or UI string stays exactly as it was emitted.

## Apply the metadata model

### [Title](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue)

- State the outcome or work directly.
- Write it in English, using the repository's established technical terms.
- Do not add Priority, Type, area, or conventional-commit prefixes such as `[P1]`, `[Bug]`, `feat:`, or `refactor(web):`.
- Do not translate identifiers, product names, API names, or conventional technical terms merely to make the title monolingual.
- Preserve titles managed by automation. Examples include Renovate's `Dependency Dashboard` and configuration-warning Issues. Check the generator's configuration before renaming any bot-authored Issue.

### [Issue type](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/managing-issue-types-in-an-organization)

Assign one primary kind of work:

- `Bug`: unexpected or incorrect behavior.
- `Feature`: a product, user, or platform capability or outcome.
- `Task`: design, investigation, documentation, migration, maintenance, testing, or operational work.

Do not create an `Epic` issue type when an Epic can also be a Feature or Task. Represent hierarchy separately with the `epic` label and Sub-issues.

### [Fields](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-and-managing-issue-fields)

These are Issue fields: organization-level typed metadata shown in the Issue sidebar next to assignees, labels, and type. They are not Projects custom fields, which belong to a single Project — see [About issue fields in projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/understanding-fields/about-issue-fields) for how the two differ. An organization owner defines them in organization settings ([Managing issue fields in your organization](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/managing-issue-fields-in-your-organization)).

`Priority` and `Effort` below are organization-defined single-select fields, not built-in ones. Read the actual field names and option sets with `gh api "/orgs/ORG/issue-fields"` before writing values, and map the following meanings onto whatever the organization already defines.

- `Priority` expresses importance or sequencing pressure, not size.
  - `Urgent`: release-, security-, or operation-blocking work.
  - `High`: near-term important work.
  - `Medium`: planned work without immediate pressure.
  - `Low`: optional or opportunistic work.
- `Effort` expresses relative implementation size.
  - `High`: broad, uncertain, or cross-system work.
  - `Medium`: bounded work spanning several components.
  - `Low`: localized and well-understood work.
- Set Effort on actionable leaf Issues. Leave parent Epics unset to avoid double counting.
- Do not retroactively guess Effort for closed Issues unless the history provides credible evidence.
- Set dates only from an actual plan or commitment; never invent them.

### [Labels](https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/managing-labels)

Use labels only for orthogonal facets that types and fields do not express, for example:

- ownership or component: `area/server`, `area/mobile`
- cross-cutting concern: `security`, `documentation`
- workflow or resolution: `duplicate`, `blocked`, `waiting-for-release`, `good first issue`
- hierarchy role: `epic`

Remove or avoid labels such as `type/*`, `priority/*`, `effort/*`, `bug`, or `enhancement` when the equivalent Issue type or field is available. Remember that repository labels can also be used by pull requests; inspect that impact before deleting a label.

### [Milestone](https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/about-milestones)

Give every Issue you create exactly one milestone, and choose it from the open milestones' titles and descriptions alone. The milestones are the repository's own, and so is what belongs in each: read them with `gh api --paginate 'repos/OWNER/REPO/milestones?per_page=100'` before choosing, rather than assuming a set of names, and choose the open milestone whose description the work matches.

The descriptions are the one place the release plan is written down, so nothing else is evidence for the choice: not a comparable existing Issue, not the parent or its Sub-issues, not other Issues in the same area, and not `AGENTS.md` or any other document in the repository. An existing Issue only shows where similar work was filed under the descriptions of its day; once a description is rewritten, following it files new work by a plan that no longer exists. For the same reason, do not write what each milestone covers into `AGENTS.md` or any other file in the repository: a second copy drifts from the one on GitHub with nothing to catch it.

- When the request names a milestone, use it as named. That is the user's decision, not an inference.
- Judge each Issue on its own, a parent and each of its Sub-issues included. A parent's milestone says nothing about where each of its deliverables falls, and two Issues that do land together match the same description without a rule tying them.
- A description matches the work it covers by common sense, not only the work it names word for word: the descriptions say what each milestone is for, not every case that falls in it. A defect found before a release in a feature that release ships goes in that release's milestone, whether or not its description mentions defects.
- Decide without asking when one milestone is the obvious home for the work.
- Among the milestones that could hold the work, ask only when two are genuinely equal candidates — for example, whether a piece of work blocks a release or can follow it. Ask the user that one question, naming the candidates, and propose the change to the descriptions that would have settled it, so the answer is written where the next choice reads it instead of being left behind as a precedent. Edit a description only when the user accepts the change.
- Never create, rename, or close a milestone unless the user asks for it. When no existing milestone fits, ask rather than inventing one.
- A pull request carries no milestone, and `gh pr create` is not given `--milestone`. It is tied to the Issue it closes by `Fixes #N`, so the release it belongs to is read from that Issue's milestone; a copy on the pull request is one more place for the plan to disagree with itself when the Issue moves.

## Model hierarchy and sequencing

Use these relationships for distinct purposes:

- `epic` label: mark an Issue that represents a multi-Issue outcome with a finite completion condition.
- [Sub-issues](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues): enumerate the deliverables that compose the parent outcome.
- [`blocked by` / `blocking`](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-issue-dependencies): express a real execution prerequisite.
- Plain references: connect related work that does not impose hierarchy or order.

An epic is one outcome that several Issues share, with a completion condition that can be met: it closes when its Sub-issues have delivered that outcome, such as one feature filed as an Issue per layer. Keep the parent's Type as Feature or Task. Use an existing epic as the parent only when the Issue is one of the deliverables of its outcome, and create a new one only when several Issues compose an outcome no existing Issue states. Avoid turning a design task into a parent merely because it happens first.

Do not group Issues under a parent because they share a theme. Findings such as the separate causes of CI failures, each fixed on its own, are filed as separate Issues with no common parent: a parent like "make CI stable" gains a Sub-issue every time another finding turns up, and never closes. Give the overall picture in the report to the user instead.

An Issue should have only one parent. A parent may still participate in dependency Relationships, but do not duplicate a parent-child relationship as a dependency unless completion order genuinely requires it.

### A prerequisite found for an existing Issue

When an existing Issue turns out to block another one, the prerequisite becomes part of the outcome the blocked Issue belongs to:

1. Link it with `blocked by` on the blocked Issue.
2. Put it under the blocked Issue's parent, replacing any parent it had before. The parent follows from what it blocks, not from what it is about: a parent whose topic resembles the prerequisite's is not its outcome.
3. Order it before the blocked Issue among that parent's Sub-issues, with `reprioritizeSubIssue` and the blocked Issue as `beforeId` as [references/github-api.md](references/github-api.md) shows. A Sub-issue added through `--parent` or `--add-sub-issue` lands at the end of the list, after the Issue it blocks.

When the blocked Issue has no parent, the `blocked by` link is the whole of it.

### Work that waits for a release

Some work can ship only in a release after the one that carries its prerequisite: a privilege, a column, or an RPC that the previous release still uses is retired only once a release that no longer uses it has been tagged (**Compatibility between adjacent releases** in `AGENTS.md`). Which mark such an Issue carries depends on where the prerequisite stands:

- The prerequisite's pull request is not merged yet: the Issue is `blocked by` the prerequisite's Issue, and carries no label.
- The prerequisite's pull request is merged and no release carries it: the Issue carries the `waiting-for-release` label. `blocked by` now points to a closed Issue, so without the label the Issue looks ready while it is not, and the only other way to tell is to compare its acceptance criteria against the release tags. Every release is cut from `main`, so the first release published after the merge, prereleases aside, carries the prerequisite.

A prerelease, a tag with a suffix such as `v1.0.0-rc.1`, does not count: **Two releases side by side** in `docs/en/2-deployments/10-releases.md` leaves prereleases out of what the next release keeps working with. `git tag --contains <merge commit> 'v*'` listing no tag without a suffix says no release carries the prerequisite.

The label is for that wait alone. An Issue that only needs its prerequisite merged, such as the frontend Issue of a change that spans the backend and the web apps, is ready once the prerequisite lands and never carries it.

Apply the label when you find an Issue in the second state, while triaging or before starting it. Do not remove it by hand: the maintenance bot in publira/agents removes it when the next release is published, and the Issue is ready from then on. The bot removes it on a prerelease as well until publira/agents#419 is fixed; put it back when that happens.

### Work that spans the backend and the web apps

Such work lands as two stacked pull requests, one per layer, and every pull request closes its own Issue, so file it as two Issues:

- the backend one — the `proto/` contract, the schema, and the server that serves it
- the frontend one — the screens, forms, controls, and flows that consume it, `blocked by` the backend one

Web edits that only follow from the backend change and have no screen of their own — an audit-log label and its catalog entries, a new entry in a table the web apps keep, a new service on an `@publira/api-client` client, a type or a call site re-fitted to regenerated code — ride in the backend pull request, as the stacking section of `AGENTS.md` lists. Name them in the backend Issue's scope; they are not a frontend Issue, and work whose web side is only such edits is one backend Issue.

A backend Issue whose behaviour no screen exposes once it lands carries no `docs/` page in its scope or acceptance criteria. The `docs/` pages of the feature, with their screenshots, belong to the frontend Issue that first exposes it: a page written earlier describes settings and controls no one can find yet, and has no screen to show. This is about `docs/` alone. Name in the backend Issue's scope every `README.md`, `AGENTS.md`, doc comment, and `proto/` comment the backend change makes wrong or incomplete, because those travel with the code they describe, and keep in it a `docs/` page about behaviour a screen or an operator can already reach, such as an environment variable or a deployment step.

Give each its own title naming its layer's outcome, its own Effort, its own `area/*` label, and its own milestone, and put both under the same parent when the work has one. When a single Issue already covers both layers, split it rather than filing a second one next to it: narrow the existing Issue to one layer, including its title and purpose, and move the other layer's scope and acceptance criteria to the new Issue.

### A reader-facing feature: the storefront and the mobile app together

The storefront (`apps/web-storefront`) and the mobile app (`mobile/`) are two clients of the same public API in `proto/publira/v1`, and a reader expects to find the same features in both. A reader-facing feature therefore has two frontend Issues, not one: the storefront one (`area/web-storefront`) and the mobile one (`area/mobile`), both under the same parent, and both `blocked by` the backend Issue when the feature needs a change to `proto/`, `db/`, or `server/`. A feature built on a public RPC that already exists has no backend Issue, and the two client Issues stand on their own. Each gets the milestone its own work matches; the feature is the same to a reader in either client, so the two match the same description, and a mobile Issue placed in a later milestone than its storefront counterpart says in its body why the app waits. File both in the same run: an app Issue filed later, on its own, is how the app falls behind the storefront without anyone deciding that it should. The storefront's pull request needs that number too — `pnpm reader-parity:check` holds every reader-facing page and public API call of the storefront to an entry in `mobile/integration_test/reader_parity.json`, and an entry for a feature the app does not have yet is an `exception` naming the mobile Issue (`"Not in the app yet: #NNNN."`).

Only one client gets an Issue when the feature exists because of that client's medium:

- the storefront alone: the sitemap, `robots.txt`, payment webhooks, Open Graph cards, and anything else that serves a crawler, a payment provider, or a link preview rather than a reader
- the app alone: offline downloads, push notifications, store purchases, and anything else the operating system or an app store provides

When a feature is left to one client for any other reason, that client's Issue says why in its body. The admin and platform consoles have no mobile counterpart, so none of this applies to them.

The two client Issues land as two pull requests, never one that mixes the web apps and `mobile/`, even when a single Issue names both: the clients are written in different languages and reviewed by different readings, and neither compiles against the other's code. A change to the `locales/*.json` catalogs both generate their copy from goes in the lower pull request of a stack, or lands first on its own, so that each client's pull request builds on a catalog that already has its keys.

## [Create an Issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue)

1. Search for duplicates, bot-managed equivalents, and suitable existing parents.
2. Write a content-only title.
3. Write a body containing only useful sections, typically purpose, background, scope, non-scope, acceptance criteria, and implementation notes.
4. Set Type, Priority, leaf Effort, orthogonal labels, milestone, parent, and genuine dependencies.
5. If the Issue is a multi-Issue outcome, add `epic`, leave Effort unset, and attach its Sub-issues.
6. Re-read the created Issue from GitHub and verify every value.

Do not repeat structured metadata in the title or add hand-maintained `Parent`, `Priority`, or `Blocked by` sections when GitHub's native fields already represent it. Preserve useful historical prose during migrations; do not rewrite bodies solely for cosmetic uniformity.

Leave an Issue you file for later, or for another session, unassigned and in the status GitHub gives it. Assign it and set its status only when the same session goes on to work on it, as described next.

## Flakiness caused by an upstream defect

When a test is flaky because of a known defect in a release of an upstream dependency, allow it for the time being — an expected-error pattern, or a setting that avoids the defective path — and file one Issue for taking the allowance out once a release with the fix is in use. Do not ask upstream for a backport.

- The Issue is a `Task` with the `area/*` label of the code that allows the flakiness, `Low` Priority and `Low` Effort. When it can be done depends on an upstream release rather than on any release of this repository, so it is long-term work, and its milestone is the one whose description takes work tied to no release.
- The code that allows the flakiness cites that Issue in a comment, so whoever takes the allowance out finds it, and whoever reads the allowance knows it is temporary.

## [Start and stop work on an Issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/assigning-issues-and-pull-requests-to-other-github-users)

The status is GitHub's [issue status](https://github.blog/changelog/2026-11-23-issue-statuses-and-repository-boards-are-in-public-preview/): Backlog, Todo, In progress, In review, Done, Not planned, or Duplicate. `gh` has no flag for it, so read and set it through GraphQL as [references/github-api.md](references/github-api.md) shows.

1. Read the Issue's assignees, status, and labels. Stop and report when someone else is assigned, the status is In progress or In review, or the Issue carries `waiting-for-release`.
2. Assign the signed-in account with `gh issue edit NUMBER --add-assignee @me`.
3. Set the status to In progress. Assigning a user moves the Issue to Todo, so do this after step 2.
4. Open the pull request that closes the Issue as **The pull request that closes an Issue** below describes.
5. After the pull request is open, read the status back. GitHub moves it to In review for an open pull request and leaves it In progress for a draft; set it yourself when it did not move.
6. When the session ends without a pull request, remove the assignment with `--remove-assignee @me` and set the status back to the one read in step 1.

Do not set Done to finish work: it closes the Issue before the change has landed, and merging the pull request closes it as Done anyway.

## The pull request that closes an Issue

- Write `Fixes #N` in the pull request body, not only in a commit message, which a squash merge discards, and confirm that `gh pr view <n> --json closingIssuesReferences` names the Issue. The upper layer of a stack opened before `gh stack link` closes no Issue until its body is saved again (`gh pr edit <n> --body-file <file>`) once it is in the stack, and nothing reports the missing link: the Issue simply stays open when the layer merges.
- Besides the Issue it closes, the body names an Issue only when that tells the reviewer something the hierarchy does not. Leave out sibling and follow-up Issues: each number lists the pull request on that Issue's timeline, repeating what the parent already shows, and a follow-up named after a closing keyword, as in "follow in the pull request that closes #N", is closed by this merge too.
- A link in the body, in a commit message, or in a file the pull request adds reaches a page a signed-out reader can open now. A page that does not exist yet gets its link from the pull request that creates it, so that the two become reachable together; nothing in a private repository such as `publira/ops` is linked, only named. The body becomes the merge commit message, where a link that 404s stays broken for good.
- Answer a review comment once the fix is settled — checked against the precedents that decide its shape, tested, and pushed — not once per attempt, which leaves a thread of corrections the reviewer has to read to the end. Correct a mistake in a comment you already posted in that same comment: strike the wrong text through with `~~…~~` and write the correction beside it. Rewriting it so the mistake disappears hides from a reader who already acted on it that it was wrong, and a second comment splits one answer across two places.

## Normalize a backlog

1. Export all Issues, labels, types, field definitions and values, Sub-issues, and dependencies.
2. Identify machine-managed Issues and exclude their controlled titles and bodies.
3. Build a deterministic per-Issue migration table before writing:
   - old and new title
   - Type
   - Priority and Effort
   - retained and removed labels
   - parent and Sub-issues
   - dependencies
4. Test the payload on one representative Issue and read it back.
5. Apply changes in bounded batches. Watch for secondary rate limits and partial failures.
6. Delete redundant labels only after Issue migration succeeds and pull-request usage has been checked.
7. Re-fetch the complete backlog and validate it.

For closed Issues, normalize titles, Type, Priority, labels, and explicit historical relationships when requested. Avoid speculative Effort and new hierarchy that cannot be supported by the record.

## Validate the result

Confirm all applicable invariants:

- every human-managed Issue title contains only meaningful content
- automated titles remain compatible with their generators
- every Issue has the correct Type
- every Issue created in this run has exactly one open milestone: the one the request named, or else the one whose description its work matches
- no title or label duplicates Type, Priority, or Effort
- every open actionable leaf Issue has Effort
- parent Epics have `epic`, valid Sub-issues, and no Effort
- dependencies represent prerequisites rather than mere association
- every open Issue that has to ship in a release after the one carrying its prerequisite, and whose prerequisite is merged but in no release yet, has `waiting-for-release`; no other Issue has it
- no Issue has multiple parents
- every epic has a completion condition its Sub-issues can meet; no parent groups Issues that only share a theme
- every prerequisite found for an Issue that has a parent sits under that parent, before the Issue it blocks
- every open reader-facing `area/web-storefront` Issue has an `area/mobile` counterpart under the same parent, or states in its body why it does not; the counterpart is in the same milestone, or in a later one with its own body saying why the app waits
- no open backend Issue asks for a `docs/` page about behaviour that only a later layer exposes; the page is on the frontend Issue that first exposes it
- counts and sampled read-backs match the migration plan
- repository files remain unchanged unless configuration changes were explicitly required

Report created Issues, changed counts, deliberate unset fields, hierarchy, verification results, and any permission or API limitations.
