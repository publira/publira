---
name: writing-standards
description: Full text of the publira writing standards that the always-loaded root AGENTS.md only summarizes. Use when writing, translating, or reviewing a user documentation page under `docs/<locale>/` (its `updated` date, a translation of a `docs/en/` page, a bold label beside CJK text, the tenant console host `admin.<domain>`, a release image name, a run-in label, or the register, spacing, and punctuation of a translated tree's language), and when writing a page, screen copy in `locales/*.json`, or a code comment that would say something is not shown yet, has no field yet, or comes later. Read the reference for the standard you are touching before writing the text.
---

# Writing Standards

The root `AGENTS.md` carries every standard's norm and its enforcement; this file carries the full text, which would otherwise cost context in every session. Where this skill and an `AGENTS.md` disagree, `AGENTS.md` wins. Which text belongs on a documentation page at all, as opposed to a `README.md`, a doc comment, or a test, is the root `AGENTS.md`'s own, and the contract the website reads the pages by is [`docs/README.md`](../../docs/README.md).

## Standards

| Standard | Read it when | Enforcement | Full text |
| --- | --- | --- | --- |
| **Documentation pages** — `updated` is the day the pull request is merged, on every page the branch changes; a translation says what its English page says, naming screen elements by the locale's catalog; a bold label beside CJK text is set off by a space or punctuation; the console host is `admin.<domain>` or the one it was given; a release image carries its registry | Writing, translating, or reviewing any page under `docs/<locale>/` | `pnpm docs:check`, for the `updated` format, a translation's shape, `**` left as text, and an image without its registry. The rest is a review judgement | [`references/doc-pages.md`](references/doc-pages.md) |
| **A translated tree's language** — the register, spacing, punctuation, and words of the pages in `docs/<locale>/` | Writing or reviewing any page outside `docs/en/` | Partly `pnpm docs:check` and `pnpm locales:check`, as each reference says | `references/<locale>.md`, named after the tree, such as [`references/ja.md`](references/ja.md) |
| **Nothing announces a missing feature** — a page, screen copy, or a comment never says something is not shown yet or has no field yet; an Issue to implement it is filed instead | Writing a sentence about what the product does not do yet, or reviewing one | None | [`references/missing-features.md`](references/missing-features.md) |

## Editing this skill

This skill is owned by this repository. `skills/writing-standards` is the canonical copy; `.agents/skills/writing-standards` and `.claude/skills/writing-standards` are relative symlinks to it. Edit the canonical copy, never a path under `.agents/skills/*`.

When a standard moves here, `AGENTS.md` keeps its norm in one or two sentences and names its enforcement, including "none" — but no link, for the reason the root `AGENTS.md` gives under **Skill packages**. A tree added under `docs/` brings its language's reference here in the same pull request, named after its locale.
