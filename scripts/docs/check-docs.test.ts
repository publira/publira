import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";

import {
  checkPage,
  collectQuotes,
  headingAnchors,
  scan,
} from "./check-docs.ts";

const page = (frontmatter: string[], body: string[] = ["## A section"]) =>
  ["---", ...frontmatter, "---", "", ...body, ""].join("\n");

const VALID = [
  "title: Overview",
  "description: What an install runs.",
  "published: 2026-10-04",
];

const messages = (source: string): string[] =>
  checkPage("docs/en/1-page.md", source).findings.map(
    (finding) => finding.message
  );

// The lines of the findings whose message matches, in a page of docs/ja/. The
// cases that read it are Japanese prose: a CJK character beside `**` or a
// parenthesis is the behaviour under test.
const linesOf = (
  frontmatter: string[],
  body: string[],
  message: RegExp
): number[] =>
  checkPage(
    "docs/ja/1-page.md",
    page([...frontmatter, "source_updated: 2026-10-04"], body)
  )
    .findings.filter((finding) => message.test(finding.message))
    .map((finding) => finding.line ?? 0);

// The lines of the findings about an image's name, in a page of docs/en/.
const imageLines = (body: string[]): number[] =>
  checkPage("docs/en/1-page.md", page(VALID, body))
    .findings.filter((finding) => /registry/u.test(finding.message))
    .map((finding) => finding.line ?? 0);

describe("checkPage", () => {
  it("accepts a page with every required key", () => {
    assert.deepEqual(messages(page(VALID)), []);
    assert.deepEqual(messages(page([...VALID, "updated: 2026-10-05"])), []);
  });

  it("accepts a quoted value, as YAML allows", () => {
    assert.deepEqual(
      messages(
        page([
          'title: "Upgrading: the release checklist"',
          "description: 'What to run on every release.'",
          'published: "2026-10-04"',
        ])
      ),
      []
    );
  });

  it("reports a page without frontmatter, or with one left open", () => {
    assert.match(messages("## A section\n")[0] ?? "", /frontmatter/u);
    assert.match(
      messages(["---", ...VALID, "", "## A section"].join("\n"))[0] ?? "",
      /no closing/u
    );
  });

  it("reports frontmatter that is not YAML", () => {
    assert.match(
      messages(page(["title: [Overview", ...VALID.slice(1)]))[0] ?? "",
      /not valid YAML/u
    );
  });

  it("reports a missing key, an unknown key, and an empty value", () => {
    assert.deepEqual(messages(page(VALID.slice(0, 2))), [
      "The frontmatter has no `published`.",
    ]);
    assert.match(
      messages(page([...VALID, "publised: 2026-10-04"]))[0] ?? "",
      /`publised` is not a frontmatter key/u
    );
    assert.deepEqual(messages(page(['title: ""', ...VALID.slice(1)])), [
      "`title` is not a single line of text.",
    ]);
  });

  it("reports a date that is not a YYYY-MM-DD day on the calendar", () => {
    for (const published of ["2026-10-4", "2026-02-30", "October 4, 2026"]) {
      assert.deepEqual(
        messages(page([...VALID.slice(0, 2), `published: ${published}`])),
        ["`published` is not a `YYYY-MM-DD` date."],
        published
      );
    }

    assert.deepEqual(messages(page([...VALID, "updated: 2026-13-01"])), [
      "`updated` is not a `YYYY-MM-DD` date.",
    ]);
  });

  it("reports updated earlier than published", () => {
    assert.deepEqual(messages(page([...VALID, "updated: 2026-10-03"])), [
      "`updated` is earlier than `published`.",
    ]);
  });

  it("collects the former URLs a page redirects from", () => {
    const { findings, redirects } = checkPage(
      "docs/en/1-page.md",
      page([
        ...VALID,
        "redirect_from:",
        "  - /deployments/reverse-proxy",
        "  - /proxy",
      ])
    );

    assert.deepEqual(findings, []);
    assert.deepEqual(redirects, ["/deployments/reverse-proxy", "/proxy"]);
  });

  it("reports a redirect_from that is not a list of URLs below the version", () => {
    for (const value of [
      "redirect_from: /deployments/reverse-proxy",
      "redirect_from: []",
      "redirect_from: [1]",
    ]) {
      assert.deepEqual(
        messages(page([...VALID, value])),
        [
          "`redirect_from` is not a list of the URLs the page was published at before.",
        ],
        value
      );
    }

    for (const entry of [
      "deployments/reverse-proxy",
      "/deployments/reverse-proxy/",
      "/deployments/reverse-proxy.md",
      "/Deployments/Reverse-Proxy",
    ]) {
      assert.match(
        messages(page([...VALID, `redirect_from: [${entry}]`]))[0] ?? "",
        /is not a URL below the version/u,
        entry
      );
    }

    assert.deepEqual(
      messages(page([...VALID, "redirect_from: [/proxy, /proxy]"])),
      ["`/proxy` is in `redirect_from` twice."]
    );
  });

  it("reports a level-one heading in the body, in either syntax", () => {
    const [atx] = checkPage(
      "docs/en/1-page.md",
      page(VALID, ["# Overview", "", "## A section"])
    ).findings;

    assert.match(atx?.message ?? "", /`#` heading/u);
    // The frontmatter takes five lines and a blank one follows it, so the
    // heading is on line seven of the file, not line one of the body.
    assert.equal(atx?.line, 7);

    assert.match(
      messages(page(VALID, ["Overview", "========"]))[0] ?? "",
      /`#` heading/u
    );
  });

  it("reports an image without alt text, in either syntax", () => {
    const reported = checkPage(
      "docs/en/1-page.md",
      page(VALID, [
        "![](./page-diagram.png)",
        "",
        "![ ][diagram] and ![A diagram][diagram]",
        "",
        "[diagram]: ./page-diagram.png",
      ])
    ).findings;

    assert.deepEqual(
      reported.map((finding) => finding.line),
      [7, 9]
    );
    assert.match(reported[0]?.message ?? "", /no alt text/u);
  });

  it("reports a `**` that opens or closes no bold, and not one that does or sits in code", () => {
    assert.deepEqual(
      linesOf(
        VALID,
        [
          "タブには**(未追加)**と表示されます。",
          "",
          "タブには **(未追加)** と表示されます。",
          "",
          "**理由 (任意)**に入力します。`**/*.md`を対象にします。",
          "",
          "**理由 (任意)** に入力します。",
          "",
          "```bash",
          "ls **/*.md",
          "```",
        ],
        /`\*\*` is left as text/u
      ),
      [8, 12]
    );
  });

  it("reports a half-width parenthesis a letter or a digit touches outside it", () => {
    assert.deepEqual(
      linesOf(
        VALID,
        [
          "乱数(16進数)です。",
          "",
          "乱数 (16進数) です。",
          "",
          "乱数 (16進数)、または`base64` (標準)。",
          "",
          "`k1`(上のキーのID)",
          "",
          "[Amazon ECS(Fargate)](./1-page.md)の手順です。",
          "",
          "[Amazon ECS (Fargate)](./1-page.md) の手順です。",
          "",
          "| 項目 | 説明 |",
          "| --- | --- |",
          "| 乱数(16進数) | なし |",
          "",
          "## アウトボックス(メール)",
          "",
          "![「有効期限(日数)」の欄と、保存ボタン(青)がある。](./1-page.png)",
        ],
        /half-width parenthesis/u
      ),
      [8, 14, 16, 22, 24, 26]
    );
  });

  it("reports a half-width parenthesis in screen text, in bold or in 「」, as well", () => {
    assert.deepEqual(
      linesOf(
        VALID,
        [
          "**理由(任意)** に入力します。",
          "",
          "**理由 (任意)** に入力します。",
          "",
          "「保存済み(非表示)」と表示されます。",
          "",
          "「保存済み (非表示)」と表示されます。",
          "",
          "タブには「**(未追加)**」と表示されます。",
        ],
        /half-width parenthesis/u
      ),
      [8, 12]
    );
  });

  it("reports a paragraph that opens with a bold label closed by `。` or a colon", () => {
    assert.deepEqual(
      linesOf(
        VALID,
        [
          "- **税率ごとの行。** 1つの行には、同じ税率の販売だけを数えます。",
          "- **有効**: 読者が使えます。",
          "- **有効**：読者が使えます。",
          "- **有効:** 読者が使えます。",
          "",
          "**保存**を選びます。",
          "",
          "- **有効** になると、読者が使えます。",
          "",
          "「**保存しました。**」と表示されます。",
          "",
          "| 状態 | 意味 |",
          "| --- | --- |",
          "| **有効** | 読者が使えます |",
        ],
        /bold label/u
      ),
      [8, 9, 10, 11]
    );
  });

  it("leaves the run-in labels of a tree that does not set them apart", () => {
    const source = page(VALID, ["- **Active**: readers can use it."]);

    assert.deepEqual(checkPage("docs/en/1-page.md", source).findings, []);
  });

  it("leaves the parentheses of a tree that does not space them", () => {
    const source = page(
      [...VALID, "source_updated: 2026-10-04"],
      ["이유(선택)에 입력합니다."]
    );

    assert.deepEqual(checkPage("docs/ko/1-page.md", source).findings, []);
  });

  it("reports a half-width parenthesis a letter touches in the title or the description", () => {
    assert.deepEqual(
      linesOf(
        [
          "title: Amazon ECS(Fargate)",
          "description: Amazon ECS (Fargate) で動かします。",
          "published: 2026-10-04",
        ],
        ["## 概要"],
        /half-width parenthesis/u
      ),
      [1]
    );
  });

  it("does not read a `#` inside a code block as a heading", () => {
    assert.deepEqual(
      messages(page(VALID, ["```bash", "# A shell comment", "```"])),
      []
    );
  });

  it("reports an image named without its registry, and not one built from the checkout", () => {
    assert.deepEqual(
      imageLines([
        "```bash",
        "docker run --rm \\",
        "  publira/publiractl:<tag> job purge-content-events",
        "docker pull publira/web-admin:0.7.5",
        "```",
        "",
        "Pull `publira/publira:<tag>` first.",
      ]),
      [9, 10, 13]
    );
    assert.deepEqual(
      imageLines([
        "```bash",
        "docker run --rm ghcr.io/publira/publiractl:<tag> job purge-content-events",
        "docker build -t publira/web-admin:local .",
        "docker pull ghcr.io/publira/publira@sha256:0123",
        "```",
        "",
        "See [the repository](https://github.com/publira/publira/blob/main/README.md).",
        "The `publira/publira` repository: its README says more.",
      ]),
      []
    );
  });

  // A reference link is resolved through its definition, so the definition is
  // the one place its target is checked.
  it("collects every link, definition, and image with its line", () => {
    const { links } = checkPage(
      "docs/en/1-page.md",
      page(VALID, [
        "See [the overview](./2-deployments/1-overview.md).",
        "",
        "| Page | Link |",
        "| --- | --- |",
        "| Deployments | [Deployments][deployments] |",
        "",
        "![A diagram](./diagram.png)",
        "",
        "[deployments]: ./2-deployments/index.md",
      ])
    );

    assert.deepEqual(links, [
      { image: false, line: 7, url: "./2-deployments/1-overview.md" },
      { image: true, line: 13, url: "./diagram.png" },
      { image: false, line: 15, url: "./2-deployments/index.md" },
    ]);
  });

  it("takes a definition as an image or a link by how it is referenced", () => {
    const { links } = checkPage(
      "docs/en/2-deployments/index.md",
      page(VALID, [
        "![A diagram][diagram]",
        "",
        "[The overview][overview], and [the overview again][overview].",
        "",
        "[diagram]: ./diagram.png",
        "[overview]: ./1-overview.md",
        "[unused]: ./nowhere.md",
      ])
    );

    assert.deepEqual(links, [
      { image: true, line: 11, url: "./diagram.png" },
      { image: false, line: 12, url: "./1-overview.md" },
    ]);
  });
});

describe("headingAnchors", () => {
  it("lowercases the text and turns each space into a hyphen", () => {
    assert.deepEqual(
      headingAnchors(["# Connection Pools", "", "## Two  spaces"].join("\n")),
      ["connection-pools", "two--spaces"]
    );
  });

  it("keeps the text of inline code and drops its backticks", () => {
    assert.deepEqual(
      headingAnchors("## `PUBLIRA_DB_URL` and `publiractl db`\n"),
      ["publira_db_url-and-publiractl-db"]
    );
  });

  it("drops punctuation and symbols but keeps hyphens and underscores", () => {
    assert.deepEqual(
      headingAnchors(
        [
          "## AI agent trailer: `Assisted-by`, never `Co-authored-by`",
          '## Who? What! (and why) — 100% / 2.0 + C++ & "quotes"',
          "## snake_case and kebab-case",
        ].join("\n")
      ),
      [
        "ai-agent-trailer-assisted-by-never-co-authored-by",
        "who-what-and-why--100--20--c--quotes",
        "snake_case-and-kebab-case",
      ]
    );
  });

  it("keeps letters, marks, and digits outside ASCII", () => {
    assert.deepEqual(
      headingAnchors(
        ["## 著者と投稿者", "## Café Über", "## Ｆｕｌｌ　width"].join("\n")
      ),
      ["著者と投稿者", "café-über", "ｆｕｌｌwidth"]
    );
  });

  it("reads the rendered text of links and emphasis, and not of images or HTML", () => {
    assert.deepEqual(
      headingAnchors(
        "## [The *edge*](./edge.md) <sup>beta</sup> ![logo](./logo.png)\n"
      ),
      ["the-edge-beta-"]
    );
  });

  it("numbers a repeated heading, skipping a suffix a heading took already", () => {
    assert.deepEqual(
      headingAnchors(
        [
          "## Example",
          "## Example",
          "## Example 1",
          "## Example-1",
          "## Example",
        ].join("\n")
      ),
      ["example", "example-1", "example-1-1", "example-1-2", "example-2"]
    );
  });

  it("reads setext headings, and neither frontmatter nor a `#` in code", () => {
    assert.deepEqual(
      headingAnchors(
        [
          "---",
          "name: a-skill",
          "---",
          "",
          "Overview",
          "--------",
          "",
          "```bash",
          "# A shell comment",
          "```",
        ].join("\n")
      ),
      ["overview"]
    );
  });
});

describe("scan", () => {
  let repository = "";

  const write = async (file: string, source = page(VALID)): Promise<void> => {
    await mkdir(path.dirname(path.join(repository, file)), { recursive: true });
    await writeFile(path.join(repository, file), source);
  };

  /** Each finding as `file` or `file:line`, the way the check prints it. */
  const findings = async (): Promise<string[]> => {
    const reported = await scan(repository);

    return reported.map((finding) =>
      [finding.file, finding.line]
        .filter((part) => part !== undefined)
        .join(":")
    );
  };

  /** Each finding as `file:line` and the URL it names, the first thing its message quotes. */
  const urls = async (): Promise<string[]> => {
    const reported = await scan(repository);

    return reported.map(
      (finding) =>
        `${finding.file}:${finding.line} ${/^`(?<url>[^`]*)`/u.exec(finding.message)?.groups?.url ?? finding.message}`
    );
  };

  beforeEach(async () => {
    repository = await mkdtemp(path.join(tmpdir(), "check-docs-"));
    // The Markdown outside docs/en/ is listed by Git, as it is in a checkout.
    await promisify(execFile)("git", ["init", "--quiet"], { cwd: repository });
    await write(
      "docs/en/1-getting-started.md",
      page(VALID, ["See [Deployments](./2-deployments/index.md)."])
    );
    await write(
      "docs/en/2-deployments/index.md",
      page(VALID, [
        "## A section",
        "",
        "See [the overview](./1-overview.md#what-an-install-runs) and [the start](../1-getting-started.md).",
        "",
        "![A diagram](./index-diagram.png) and ![the same diagram][diagram]",
        "",
        "[diagram]: ./index-diagram.png",
        "",
        "The [code](https://github.com/publira/publira/blob/main/server/README.md#connection-pools) and [this section](#a-section).",
      ])
    );
    await write(
      "docs/en/2-deployments/1-overview.md",
      page(VALID, ["## What an install runs"])
    );
    await write("docs/en/2-deployments/index-diagram.png", "");
    await write(
      "server/README.md",
      ["# Server", "", "## Connection pools", ""].join("\n")
    );
  });

  afterEach(async () => {
    await rm(repository, { force: true, recursive: true });
  });

  it("passes a tree that follows the contract", async () => {
    assert.deepEqual(await findings(), []);
  });

  /** Each file of the English tree, translated into `docs/ja/` as of its date. */
  const translate = async (): Promise<void> => {
    await write("locales/ja.json", "{}\n");
    await write(
      "docs/ja/1-getting-started.md",
      page(
        [...VALID, "source_updated: 2026-10-04"],
        ["[デプロイ](./2-deployments/index.md)を参照してください。"]
      )
    );
    await write(
      "docs/ja/2-deployments/index.md",
      page(
        [...VALID, "source_updated: 2026-10-04"],
        [
          "## 節",
          "",
          "[概要](./1-overview.md#インストールが動かすもの)と[はじめに](../1-getting-started.md)。",
          "",
          "![図](./index-diagram.png)",
          "",
          "[この節](#節)。",
        ]
      )
    );
    await write(
      "docs/ja/2-deployments/1-overview.md",
      page(
        [...VALID, "source_updated: 2026-10-04"],
        ["## インストールが動かすもの"]
      )
    );
    await write("docs/ja/2-deployments/index-diagram.png", "");
  };

  it("passes a translated tree in step with docs/en/", async () => {
    await translate();

    assert.deepEqual(await findings(), []);
  });

  it("reports an AGENTS.md in a tree, at its root as deeper", async () => {
    await translate();
    await write("docs/ja/AGENTS.md", "# Japanese pages\n");
    await write("docs/ja/2-deployments/AGENTS.md", "# Deployments\n");

    assert.deepEqual(await findings(), [
      "docs/ja/2-deployments/AGENTS.md",
      "docs/ja/AGENTS.md",
    ]);
  });

  it("reports a tree named after no locale the UI ships", async () => {
    await write("docs/jp/1-getting-started.md");

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      ["docs/jp"]
    );
    assert.match(reported[0]?.message ?? "", /locales\/jp\.json/u);
  });

  it("reports a page or an image missing from either tree", async () => {
    await translate();
    await rm(path.join(repository, "docs/ja/2-deployments/1-overview.md"));
    await rm(path.join(repository, "docs/ja/2-deployments/index-diagram.png"));
    await write(
      "docs/ja/3-upgrading.md",
      page([...VALID, "source_updated: 2026-10-04"])
    );

    assert.deepEqual(await findings(), [
      "docs/en/2-deployments/1-overview.md",
      "docs/en/2-deployments/index-diagram.png",
      "docs/ja/2-deployments/index.md:10",
      "docs/ja/2-deployments/index.md:12",
      "docs/ja/3-upgrading.md",
    ]);
  });

  it("reports a translation behind its English page, or ahead of it", async () => {
    await translate();
    await write(
      "docs/en/2-deployments/1-overview.md",
      page([...VALID, "updated: 2026-10-20"], ["## What an install runs"])
    );
    await write(
      "docs/ja/1-getting-started.md",
      page(
        [...VALID, "source_updated: 2026-10-05"],
        ["[デプロイ](./2-deployments/index.md)を参照してください。"]
      )
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => `${finding.file}:${finding.line}`),
      [
        "docs/ja/1-getting-started.md:1",
        "docs/ja/2-deployments/1-overview.md:1",
      ]
    );
    assert.match(reported[0]?.message ?? "", /later than 2026-10-04/u);
    assert.match(
      reported[1]?.message ?? "",
      /as of 2026-10-04.*updated on 2026-10-20.*`source_updated` to 2026-10-20/u
    );
  });

  it("reports source_updated missing from a translation, or present in docs/en/", async () => {
    await translate();
    await write(
      "docs/ja/2-deployments/1-overview.md",
      page(VALID, ["## インストールが動かすもの"])
    );
    await write(
      "docs/en/1-getting-started.md",
      page(
        [...VALID, "source_updated: 2026-10-04"],
        ["See [Deployments](./2-deployments/index.md)."]
      )
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => [finding.file, finding.message]),
      [
        [
          "docs/en/1-getting-started.md",
          "`source_updated` is not a frontmatter key. A page carries `description`, `published`, `redirect_from`, `title`, `updated` and nothing else.",
        ],
        [
          "docs/ja/2-deployments/1-overview.md",
          "The frontmatter has no `source_updated`.",
        ],
      ]
    );
  });

  it("reports a translation that redirects from other URLs than its English page", async () => {
    await translate();
    await write(
      "docs/ja/2-deployments/1-overview.md",
      page(
        [
          ...VALID,
          "source_updated: 2026-10-04",
          "redirect_from:",
          "  - /overview",
        ],
        ["## インストールが動かすもの"]
      )
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      ["docs/ja/2-deployments/1-overview.md"]
    );
    assert.match(reported[0]?.message ?? "", /`redirect_from` is not the one/u);
  });

  it("reports a name that is not <n>-<slug>", async () => {
    await write("docs/en/getting-started.md");
    await write("docs/en/3-Upgrading.md");
    await write("docs/en/04-backups.md");
    await write("docs/en/5-notes.txt", "");
    await write("docs/en/operations/index.md");

    assert.deepEqual(await findings(), [
      "docs/en/04-backups.md",
      "docs/en/3-Upgrading.md",
      "docs/en/5-notes.txt",
      "docs/en/getting-started.md",
      "docs/en/operations",
    ]);
  });

  it("reports a number or a slug a sibling already has", async () => {
    await write("docs/en/2-upgrading.md");
    await write("docs/en/3-deployments.md");

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      ["docs/en/2-upgrading.md", "docs/en/3-deployments.md"]
    );
    assert.match(reported[0]?.message ?? "", /number 2/u);
    assert.match(reported[1]?.message ?? "", /slug `deployments`/u);
  });

  it("reports a directory without index.md", async () => {
    await write("docs/en/3-operations/1-backups.md");

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      ["docs/en/3-operations"]
    );
    assert.match(reported[0]?.message ?? "", /no `index.md`/u);
  });

  it("reports a page whose frontmatter or heading breaks the format", async () => {
    await write("docs/en/3-upgrading.md", page(VALID.slice(1)));
    await write("docs/en/4-backups.md", page(VALID, ["# Backups"]));

    assert.deepEqual(await findings(), [
      "docs/en/3-upgrading.md:1",
      "docs/en/4-backups.md:7",
    ]);
  });

  it("reports a relative link to a page or an image that does not exist", async () => {
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, [
        "See [the overview](./2-deployments/2-overview.md).",
        "",
        "![A diagram](./missing.png)",
      ])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => `${finding.file}:${finding.line}`),
      ["docs/en/3-upgrading.md:7", "docs/en/3-upgrading.md:9"]
    );
    assert.match(reported[0]?.message ?? "", /does not exist/u);
  });

  it("reports an image that is not a file beside the page", async () => {
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, [
        "![A remote diagram](https://example.com/diagram.png)",
        "",
        "![A fragment](#a-section)",
      ])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => `${finding.file}:${finding.line}`),
      ["docs/en/3-upgrading.md:7", "docs/en/3-upgrading.md:9"]
    );
    assert.match(reported[0]?.message ?? "", /is not a file in docs\/en\//u);
  });

  it("reports an image no page beside it shows", async () => {
    await write("docs/en/2-deployments/overview-unused.png", "");
    // Shown, but from a page in another directory.
    await write("docs/en/2-deployments/overview-elsewhere.png", "");
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, ["![A diagram](./2-deployments/overview-elsewhere.png)"])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      [
        "docs/en/2-deployments/overview-elsewhere.png",
        "docs/en/2-deployments/overview-unused.png",
      ]
    );
    assert.match(reported[0]?.message ?? "", /No page beside the image/u);
  });

  it("reports an image not named after a page that shows it", async () => {
    const names = [
      "diagram.png",
      "1-overview-diagram.png",
      "overview-.png",
      "overview-Diagram.png",
      "upgrading-diagram.png",
      "deployments-diagram.png",
      // Named after a sibling page that does not show it.
      "index-overview.png",
    ];

    await Promise.all(
      names.map((name) => write(`docs/en/2-deployments/${name}`, ""))
    );
    // Shown by both pages, and named after one of them.
    await write("docs/en/2-deployments/index-shared.png", "");
    await write(
      "docs/en/2-deployments/1-overview.md",
      page(
        VALID,
        [...names, "index-shared.png"].flatMap((name) => [
          `![A diagram](./${name})`,
          "",
        ])
      )
    );
    await write(
      "docs/en/2-deployments/index.md",
      page(VALID, [
        "![A diagram](./index-diagram.png) and ![the same diagram](./index-shared.png)",
      ])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => finding.file),
      names
        .map((name) => `docs/en/2-deployments/${name}`)
        .toSorted((a, b) => a.localeCompare(b, "en"))
    );
    assert.match(
      reported.find((finding) => finding.file.endsWith("/index-overview.png"))
        ?.message ?? "",
      /after a page that shows it \(`overview`\)/u
    );
  });

  it("passes a page that redirects from a URL no page has", async () => {
    await write(
      "docs/en/2-deployments/2-edge.md",
      page([...VALID, "redirect_from: [/deployments/reverse-proxy]"])
    );

    assert.deepEqual(await findings(), []);
  });

  it("reports a redirect from a page's URL, or one two pages claim", async () => {
    await write(
      "docs/en/2-deployments/2-edge.md",
      page([
        ...VALID,
        "redirect_from: [/deployments/overview, /deployments, /deployments/proxy]",
      ])
    );
    await write(
      "docs/en/3-proxies.md",
      page([...VALID, "redirect_from: [/deployments/proxy]"])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) => [finding.file, finding.message]),
      [
        [
          "docs/en/2-deployments/2-edge.md",
          "`/deployments/overview` in `redirect_from` is the URL of docs/en/2-deployments/1-overview.md, which the website serves instead of the redirect.",
        ],
        [
          "docs/en/2-deployments/2-edge.md",
          "`/deployments` in `redirect_from` is the URL of docs/en/2-deployments/index.md, which the website serves instead of the redirect.",
        ],
        [
          "docs/en/2-deployments/2-edge.md",
          "docs/en/3-proxies.md redirects from `/deployments/proxy` too, so the website could send it to only one of the pages.",
        ],
        [
          "docs/en/3-proxies.md",
          "docs/en/2-deployments/2-edge.md redirects from `/deployments/proxy` too, so the website could send it to only one of the pages.",
        ],
      ]
    );
  });

  it("reports a link the website cannot rewrite", async () => {
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, [
        "[A directory](./2-deployments/)",
        "",
        "[The server](../../server/README.md)",
        "",
        "[Rooted](/docs/en/1-getting-started.md)",
        "",
        "![A page](./1-getting-started.md)",
      ])
    );

    const reported = await scan(repository);
    assert.deepEqual(
      reported.map((finding) =>
        finding.message.split(" ").slice(1, 4).join(" ")
      ),
      ["is not a", "leaves docs/en/, which", "is rooted at", "is not an"]
    );
  });

  it("reports a link to main in the repository that leads to no file or no heading", async () => {
    const main = "https://github.com/publira/publira/blob/main";
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, [
        `[A missing file](${main}/server/MISSING.md)`,
        "",
        `[A missing heading](${main}/server/README.md#connection-pool)`,
        "",
        `[A heading](${main}/server/README.md#connection-pools)`,
        "",
        `[A line](${main}/server/README.md#L3) and [a directory](https://github.com/publira/publira/tree/main/server)`,
        "",
        `[Raw](${main}/server/README.md?plain=1) and [the root](${main})`,
        "",
        "[Another branch](https://github.com/publira/publira/blob/v0.3.0/server/MISSING.md) and [another host](https://example.com/server/MISSING.md#nowhere)",
      ])
    );

    assert.deepEqual(await urls(), [
      `docs/en/3-upgrading.md:7 ${main}/server/MISSING.md`,
      `docs/en/3-upgrading.md:9 ${main}/server/README.md#connection-pool`,
    ]);
  });

  it("reports a fragment no heading on the page it names produces", async () => {
    await write(
      "docs/en/3-upgrading.md",
      page(VALID, [
        "## Before you start",
        "",
        "[Here](#before-you-start), [nowhere here](#after-you-finish), and [the top](#).",
        "",
        "[There](./2-deployments/1-overview.md#what-an-install-run) and [there](./2-deployments/1-overview.md#what-an-install-runs).",
      ])
    );

    assert.deepEqual(await urls(), [
      "docs/en/3-upgrading.md:9 #after-you-finish",
      "docs/en/3-upgrading.md:11 ./2-deployments/1-overview.md#what-an-install-run",
    ]);
  });

  it("reports a link between the repository's Markdown that leads to no file or no heading", async () => {
    await write(
      "README.md",
      [
        "# Publira",
        "",
        "## Contributing",
        "",
        "[Guide](CONTRIBUTING.md#verifying-a-change) and [the server](server/README.md#connection-pools).",
        "[A missing file](server/MISSING.md) and [a missing heading](server/README.md#pools).",
        "[Here](#contributing), [nowhere here](#licence), and [rooted](/server/README.md#nowhere).",
        "[A directory](server/), [a source file](./server/main.go#L1), and [a heading in one](server/main.go#main).",
        "[Out of the repository](../website/README.md) and [another host](https://example.com/README.md#nowhere).",
        "![A missing image](./logo.png) and [the documentation](docs/en/2-deployments/1-overview.md#what-an-install-runs)",
        "",
        "[missing]: ./MISSING.md",
        "",
        "[A reference][missing]",
        "",
      ].join("\n")
    );
    await write(
      "CONTRIBUTING.md",
      ["# Contributing", "", "## Verifying a change", ""].join("\n")
    );
    await write("server/main.go", "package main\n");
    await write(
      "server/AGENTS.md",
      "[Up](../README.md#publira) and [down](../README.md#publira-1).\n"
    );
    await write(
      "skills/a-skill/SKILL.md",
      [
        "---",
        "name: a-skill",
        "description: Does a thing.",
        "---",
        "",
        "[A reference](references/MISSING.md)",
        "",
      ].join("\n")
    );

    assert.deepEqual(await urls(), [
      "README.md:6 server/MISSING.md",
      "README.md:6 server/README.md#pools",
      "README.md:7 #licence",
      "README.md:7 /server/README.md#nowhere",
      "README.md:9 ../website/README.md",
      "README.md:10 ./logo.png",
      "README.md:12 ./MISSING.md",
      "server/AGENTS.md:1 ../README.md#publira-1",
      "skills/a-skill/SKILL.md:6 references/MISSING.md",
    ]);
  });

  it("leaves vendored skills, dependencies, ignored files, and other Markdown alone", async () => {
    const broken = "[A missing file](./MISSING.md)\n";
    await write(".gitignore", "/build/\n");
    await write(".agents/skills/vendored/SKILL.md", broken);
    await write(".agents/skills/vendored/README.md", broken);
    await write("packages/ui/node_modules/dependency/README.md", broken);
    await write("build/README.md", broken);
    await write(".github/pull_request_template.md", broken);

    assert.deepEqual(await findings(), []);
  });

  it("passes a quote that a page shows as a code block", async () => {
    await write(
      "docs/en/2-deployments/1-overview.md",
      page(VALID, [
        "## What an install runs",
        "",
        "```bash",
        "publiractl db version",
        "```",
      ])
    );
    await write(
      "scripts/restore.sh",
      [
        "#!/usr/bin/env bash",
        'version="$(',
        "  # quoted by docs/en/2-deployments/1-overview.md",
        "  publiractl db version",
        "  # end of quote",
        ')"',
        "",
      ].join("\n")
    );

    assert.deepEqual(await findings(), []);
  });

  it("reports a quote its page does not show, or names no page", async () => {
    await write(
      "scripts/restore.sh",
      [
        "# quoted by docs/en/2-deployments/1-overview.md",
        "publiractl db version",
        "# end of quote",
        "# quoted by docs/en/2-deployments/9-missing.md",
        "publiractl db version",
        "# end of quote",
        "# quoted by server/README.md",
        "publiractl db version",
        "# end of quote",
        "",
      ].join("\n")
    );

    assert.deepEqual(await findings(), [
      "scripts/restore.sh:1",
      "scripts/restore.sh:4",
      "scripts/restore.sh:7",
    ]);
  });

  const listScenarios = (...names: string[]): Promise<void> =>
    write(
      "db/seeds/scenarios/README.md",
      [
        "# Scenarios",
        "",
        "| File | Description |",
        "| --- | --- |",
        ...names.map((name) => `| \`${name}\` | A tenant |`),
        "",
      ].join("\n")
    );

  it("passes scenario seeds that each have a row and a number of their own", async () => {
    await write("db/seeds/scenarios/010_multi_tenant.sql", "");
    await write("db/seeds/scenarios/011_other_tenant.sql", "");
    await write("db/seeds/scenarios/unnumbered.sql", "");
    await listScenarios(
      "010_multi_tenant.sql",
      "011_other_tenant.sql",
      "unnumbered.sql"
    );

    assert.deepEqual(await findings(), []);
  });

  it("reports a scenario seed without a row, a row without a seed, and a number two seeds share", async () => {
    await write("db/seeds/scenarios/010_multi_tenant.sql", "");
    await write("db/seeds/scenarios/010_other_tenant.sql", "");
    await write("db/seeds/scenarios/020_unlisted.sql", "");
    await listScenarios(
      "010_multi_tenant.sql",
      "010_other_tenant.sql",
      "030_gone.sql"
    );

    assert.deepEqual(await findings(), [
      "db/seeds/scenarios/010_other_tenant.sql",
      "db/seeds/scenarios/020_unlisted.sql",
      "db/seeds/scenarios/README.md:7",
    ]);
  });
});

describe("collectQuotes", () => {
  it("collects the lines between the comments, without the first one's indentation", () => {
    const { findings, quotes } = collectQuotes(
      "scripts/restore.sh",
      [
        "  # quoted by docs/en/1-page.md",
        "  pg_restore --list publira.dump \\",
        "    > publira.list",
        "",
        "  # end of quote",
      ].join("\n")
    );

    assert.deepEqual(findings, []);
    assert.deepEqual(quotes, [
      {
        line: 1,
        page: "docs/en/1-page.md",
        text: "pg_restore --list publira.dump \\\n  > publira.list\n",
      },
    ]);
  });

  it("reports a quote no end of quote closes", () => {
    const { findings, quotes } = collectQuotes(
      "scripts/restore.sh",
      [
        "# quoted by docs/en/1-page.md",
        "publiractl db version",
        "# quoted by docs/en/1-page.md",
        "publiractl storage test",
        "# end of quote",
        "# quoted by docs/en/1-page.md",
      ].join("\n")
    );

    assert.deepEqual(
      findings.map((finding) => finding.line),
      [1, 6]
    );
    assert.deepEqual(
      quotes.map((quote) => quote.text),
      ["publiractl storage test"]
    );
  });
});
