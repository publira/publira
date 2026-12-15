# Nothing announces a missing feature

A documentation page, a screen's copy, and a code comment never say that something is not shown yet, has no field yet, or comes later: 「サイトにはまだ表示されません」, "this page has no field for it yet", "the app will support this in a later release".

## What to do instead

Such a sentence marks a feature that is missing. File an Issue to implement it, with the `organize-github-issues` skill, instead of writing the sentence. Describe what the product does now and leave the gap unsaid, or leave the passage out until the feature lands. The work on that Issue removes whatever text described the gap, so the gap is described in one place, the Issue, and closed in one pull request.

Do not file the gap as a wording defect of the page or the copy, and do not leave it for "the next time someone touches the page". Rewording the sentence keeps the feature missing.

## Why

Text that follows how far a feature has rolled out tells the reader about the backlog rather than about the product. It also has to be rewritten each time another surface catches up — "the site only" becomes "the site and the app" — and what it says depends on the order the surfaces ship in, which is upkeep with nothing in it for the reader.

## What it does not cover

- The `exception` of an entry in `mobile/integration_test/reader_parity.json`, worded as the `organize-github-issues` skill prescribes (`"Not in the app yet: #NNNN."`). It is a record that `pnpm reader-parity:check` reads, not copy anyone sees, and it names the Issue that closes it.
- A delay that is how the feature works, not a gap in it, such as figures that appear once the day's statistics have been built.
- A reference to an open Issue in a code comment, which the root `AGENTS.md` allows under **Issue references in documentation and code comments**.

No lint covers this: no tool can tell a gap from a description.
