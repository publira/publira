---
name: writing-standards
description: The publira writing standards, in full. Use when writing, translating, or reviewing a user documentation page under `docs/<locale>/` (its `updated` date, a translation of a `docs/en/` page, a bold label beside CJK text, the tenant console host `admin.<domain>`, a release image name, a run-in label, or the register, spacing, and punctuation of a translated tree's language), when naming the person credited on a work or the writer of a comment, in an identifier or in the copy of any locale (`creator` and Author / 著者 / 작가 / 作者, never クリエイター / 크리에이터 / 创作者; `author` and Commenter / 投稿者 / 작성자 / 评论者 / 留言者), and when writing a page, screen copy in `locales/*.json`, or a code comment that would say something is not shown yet, has no field yet, or comes later. Read the reference for the standard you are touching before writing the text.
---

# Writing Standards

This file carries each standard in full, so that none of it costs context in every session through the root `AGENTS.md`. Where this skill and an `AGENTS.md` disagree, `AGENTS.md` wins. Which text belongs on a documentation page at all, as opposed to a `README.md`, a doc comment, or a test, is the root `AGENTS.md`'s own, and the contract the website reads the pages by is [`docs/README.md`](../../docs/README.md).

## Standards

| Standard | Read it when | Enforcement | Full text |
| --- | --- | --- | --- |
| **Documentation pages** — `updated` is the day the pull request is merged, on every page the branch changes; a translation says what its English page says, naming screen elements by the locale's catalog; a bold label beside CJK text is set off by a space or punctuation; the console host is `admin.<domain>` or the one it was given; a release image carries its registry | Writing, translating, or reviewing any page under `docs/<locale>/` | `pnpm docs:check`, for the `updated` format, a translation's shape, `**` left as text, and an image without its registry. The rest is a review judgement | [`references/doc-pages.md`](references/doc-pages.md) |
| **A translated tree's language** — the register, spacing, punctuation, and words of the pages in `docs/<locale>/` | Writing or reviewing any page outside `docs/en/` | Partly `pnpm docs:check` and `pnpm locales:check`, as each reference says | `references/<locale>.md`, named after the tree, such as [`references/ja.md`](references/ja.md) |
| **A credited creator: `creator` in code, "Author" on screen** — the person credited on a work is a `creator` in every identifier and takes one word per locale on screen; the writer of a comment keeps `author` and a word of its own | Naming an identifier for either concept, or writing or translating copy that names either of them | None. Which sense an `author` belongs to, and the displayed word, are review judgements | [`references/credited-creator.md`](references/credited-creator.md) |
| **Nothing announces a missing feature** — a page, screen copy, or a comment never says something is not shown yet or has no field yet; an Issue to implement it is filed instead | Writing a sentence about what the product does not do yet, or reviewing one | None | [`references/missing-features.md`](references/missing-features.md) |

## Editing this skill

This skill is owned by this repository. `skills/writing-standards` is the canonical copy; `.agents/skills/writing-standards` and `.claude/skills/writing-standards` are relative symlinks to it. Edit the canonical copy, never a path under `.agents/skills/*`.

When a standard moves here, it leaves `AGENTS.md` altogether, its norm and any link included, for the reason the root `AGENTS.md` gives under **Skill packages**, and the `description` above names it. A tree added under `docs/` brings its language's reference here in the same pull request, named after its locale.
