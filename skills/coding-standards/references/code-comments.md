# What a code comment holds

A comment gives this repository's reason for the code beside it: why a value is what it is, what a naive alternative would break, in a sentence, and what was measured. That is the reasoning **What a README holds** in the root `AGENTS.md` sends to the code site, and it is all a comment is for.

## What it leaves out

- What the code, an identifier, or the official documentation or JSDoc of the API it calls already says. The reader can get that from the source itself, and a second copy drifts from it.
- The alternatives weighed and rejected, and the history of the change. Those belong in the pull request body, which records its moment and is never rewritten. Saying what a naive alternative would break, and stopping there, is the reason itself.

## How long it is

A comment is as long as the comments around it. A comment that is shortened keeps its reason: what goes is the restatement and the narration around it, not the sentence that says why.

## What it does not cover

A line a tool or a test reads, such as a `Minimum role:` line in `proto/`, a `# renovate:` mark, or the reason a `//nolint` or `oxlint-disable` directive carries, is held to what that tool expects rather than to this.

## Why

Every line of a comment is read by whoever opens the file, every agent session included, and a comment that carries no reason buries the ones that do.

No lint covers this; it is a review judgement, because no tool can tell a reason from a restatement. A comment that predates the rule is a leftover, not a precedent: cut it down to its reason rather than writing a neighbour in its style.
