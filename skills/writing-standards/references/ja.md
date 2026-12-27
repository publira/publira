# Writing Japanese pages

How a page under `docs/ja/` is written. What every translated page keeps from its English page, and how it is kept in step, is in [Translating a page](doc-pages.md#translating-a-page).

Japanese pages are written in the polite form, with no space between Japanese and Latin letters, digits, or inline code. Parentheses in prose are half-width, with a space on their outer side where a letter or a digit would otherwise touch them, since a half-width parenthesis run straight into Japanese is hard to pick out: `設定 (任意) は`, but `設定 (任意)、`. A colon, full-width or not, is an English device and is not used; the sentence says the same thing in Japanese. An enumeration inside a sentence joins its items with と, や, or 、, one way per list, and never with 中黒. A 読点 marks a pause the reader needs to parse the sentence, not every clause, and a sentence that needs many of them is split instead. Screen text quoted from `locales/ja.json`, in bold or in 「」, keeps the catalog's own characters, and the catalog sets its parentheses the same way, so a quoted label follows this rule too.

One concept takes one Japanese word on every page. Every word but the edge's is the catalog's, which **Japanese wording** in [`locales/README.md`](../../../locales/README.md#japanese-wording) fixes, so that prose and the labels it quotes agree:

| Concept | Word | Not |
| --- | --- | --- |
| Sign in, sign out | ログイン、ログアウト | サインイン, except in Apple's own name for its service, Appleでサインイン |
| Provider | プロバイダー | プロバイダ |
| Browser | ブラウザー | ブラウザ |
| Web | ウェブ, as in ウェブアプリ, ウェブサイト, and ウェブの決済 | Web, except inside a name written in Latin letters, such as Web Push, Webhook, WebP, and Bing Webmaster Tools, or a label another service's screen shows as **Web** |
| Operator | オペレーター, both for whoever runs the install and for an account of the Platform Console | 運用者 |
| Edge | リバースプロキシ | エッジ |

An English run-in label, a bold phrase that opens a list item or a paragraph for the text after it to explain (`- **Routing.** text`), becomes a heading or a table here: headings when each item is long enough to read as a section of its own, and a table with the labels in its first column when the items are parallel and short enough to sit in a cell. It is never kept as `**語。** 本文` or `**語**: 本文`. A label closed with 。 reads as a sentence that stops short of the one it introduces, and the colon is the English device the paragraph above rules out.

`pnpm docs:check` fails on a paragraph that opens with a bold label closed by 。 or a colon, and on a half-width parenthesis that a letter or a digit touches on its outer side, inside bold and 「」 as well, and `pnpm locales:check` fails on one in `locales/ja.json`.
