# Documentation pages

How a page under `docs/<locale>/` is written, in `docs/en/` and in every translation of it. [`docs/README.md`](../../../docs/README.md) is the contract the website reads them by — the names, the URLs, the frontmatter, and the link rules — and the root [`AGENTS.md`](../../../AGENTS.md#user-documentation-docs) says which text belongs on a page at all.

## `updated`: the day the pull request is merged

A change to a page, in any locale's tree, that a reader should notice sets the page's `updated` frontmatter to the day the pull request that makes it is merged, in that same pull request. A pull request is merged on the day of its last push, so the date is set to the day of each push, never left at the day the pull request was opened, and every page the branch changes carries it, translations included, whichever of the branch's commits changed the page. A reader should notice a new or removed step, requirement, option, screen, or behaviour, a corrected statement of fact, and a rewrite that recasts the page, such as a list turned into headings or a table. A typo or a broken link does not bump it. The format of the key — `YYYY-MM-DD`, never earlier than `published`, omitted until there is a first such change — is the one in the frontmatter table under **Page format** in [`docs/README.md`](../../../docs/README.md#page-format).

Each page carries its own `updated`, so a translated page is judged by what changed in its own body for its own reader, not by the date of the English page it follows.

The author makes that judgement and bumps the date before requesting review, and the reviewer confirms the judgement rather than making it. The website shows `updated` on the page and hands it to search engines as the page's modification date, so a body that changed under an older date tells a returning reader, and a crawler, that there is nothing new to read. A bump left for review to ask for costs a review round and a follow-up commit every time.

`pnpm docs:check` enforces the format. Whether a change is one a reader should notice is a review judgement, which no program can make.

## Translating a page

A translated page says what its English page says, for a reader of that locale: every step, condition, caveat, and reason survives, and nothing is added that the English page does not say. A fact that is wrong or missing in the translation is fixed in the English page first and carried across, so the two never disagree on what the product does.

A screen element is named by its label in that locale's catalog, `locales/<locale>.json`, at the key whose `locales/en.json` text the English page uses, so the reader finds on screen the words the page names. The credited creator and the writer of a comment take the words the root [`AGENTS.md`](../../../AGENTS.md#a-credited-creator-creator-in-code-author-on-screen) fixes for that locale.

How a page is written in a translated tree's language — its register, its spacing, its punctuation, and the words it prefers — is in the reference beside this one named after that tree's locale, `<locale>.md`. The pull request that adds a tree adds its reference too.

CommonMark does not close `**` between punctuation and a letter, nor open it between a letter and punctuation, and it reads a CJK character as a letter. A bold label that starts or ends with punctuation, such as `**理由 (任意)**`, therefore renders only when a space or punctuation sets it off from the word beside it: `**理由 (任意)** に` and `**理由 (任意)**、`, not `**理由 (任意)**に`, which stays as literal asterisks. `pnpm docs:check` fails on a `**` a page leaves as text.

`pnpm docs:check` checks the shape a translation keeps — the pages and images it mirrors, the `source_updated` it records, and the links and anchors it resolves. Whether its text says what the English page says is a review judgement.

## The console host: `admin.<domain>` or the one it was given

A tenant's console is served on `admin.<domain>` only by default: an install gives it another host with `--admin-domain` or the Platform Console's **Admin domain** field. A page that names the console host — a DNS record, a certificate, the edge's host list, a setup prompt, a sign-in URL — therefore never names `admin.<domain>` alone. It names both, as in "`admin.<domain>`, or the one it was given with `--admin-domain`", or points to the URL `publiractl setup` prints. A reader whose console is on another host would otherwise put the wrong name in DNS and the edge, and find nothing answering where the page sends them.

No check enforces this. `admin.<domain>` alone is right where a page means the default itself, such as what emptying **Admin domain** moves the console back to, and telling the two apart is a review judgement.

## Images: named with their registry

A page names a release image as `ghcr.io/publira/<name>:<tag>`, in a command as in prose. Without the registry, Docker looks `publira/<name>:<tag>` up on Docker Hub, where no release is published, so the reader's pull fails or fetches whatever someone else publishes under that name. `publira/<name>:local` is the name of an image built from the checkout and stays as it is.

`pnpm docs:check` fails on a page that names an image `publira/<name>:<tag>` with nothing in front of it.
