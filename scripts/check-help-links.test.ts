import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { HelpTopics, Inventory } from "./check-help-links.ts";
import { findProblems, screenRoute } from "./check-help-links.ts";

const LABELS_PAGE = "4-console/1-catalog/3-labels.md";

const documentation = new Map([
  [`en/${LABELS_PAGE}`, ["creating-a-label", "on-the-site"]],
  [`ja/${LABELS_PAGE}`, ["レーベルの作成", "サイトでの表示"]],
]);

const titleRow = (link: string): string =>
  `<ConsolePage.TitleRow><ConsolePage.Title>Labels</ConsolePage.Title>${link}</ConsolePage.TitleRow>`;

const inventory = (overrides: Partial<Inventory> = {}): Inventory => ({
  docLocales: ["en", "ja"],
  headings: (locale, page) =>
    Promise.resolve(documentation.get(`${locale}/${page}`) ?? null),
  screens: new Map([
    [
      "/labels",
      titleRow('<HelpLink screen="admin.labels.title" topic="/labels" />'),
    ],
    [
      "/labels/new",
      titleRow(
        '<HelpLink screen="admin.labels.new_title" topic="/labels/new" />'
      ),
    ],
  ]),
  ...overrides,
});

const help = (overrides: Partial<HelpTopics> = {}): HelpTopics => ({
  locales: ["en", "ja"],
  topics: {
    "/labels": { page: LABELS_PAGE },
    "/labels/new": {
      page: LABELS_PAGE,
      section: { en: "creating-a-label", ja: "レーベルの作成" },
    },
  },
  ...overrides,
});

describe("screenRoute", () => {
  it("names a screen by its route without the route groups", () => {
    assert.equal(screenRoute("(protected)/labels/new/page.tsx"), "/labels/new");
    assert.equal(screenRoute("(protected)/page.tsx"), "/");
    assert.equal(screenRoute("login/page.tsx"), "/login");
  });
});

describe("findProblems", () => {
  it("passes when every screen links to a page and section every locale has", async () => {
    assert.deepEqual(await findProblems(help(), inventory()), []);
  });

  it("reports a screen without a topic or without a Help link", async () => {
    const screens = new Map(inventory().screens);
    screens.set("/genres", "<ConsolePage.Root />");

    const problems = await findProblems(help(), inventory({ screens }));

    assert.equal(problems.length, 2);
    assert.match(problems[0] ?? "", /\/genres has no topic/u);
    assert.match(problems[1] ?? "", /\/genres renders no <HelpLink>/u);
  });

  it("reports a Help link naming another screen's topic", async () => {
    const screens = new Map(inventory().screens);
    screens.set(
      "/labels/new",
      '<HelpLink screen="admin.labels.new_title" topic="/labels" />'
    );

    const problems = await findProblems(help(), inventory({ screens }));

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /naming topic="\/labels\/new"/u);
  });

  it("reports a Help link outside the title's row", async () => {
    const screens = new Map(inventory().screens);
    screens.set(
      "/labels/new",
      `${titleRow("")}<ConsolePage.Description>New</ConsolePage.Description><HelpLink screen="admin.labels.new_title" topic="/labels/new" />`
    );
    screens.set(
      "/labels",
      '<AuthScreen.TitleRow><HelpLink screen="admin.labels.title" topic="/labels" /></AuthScreen.TitleRow>'
    );

    const problems = await findProblems(help(), inventory({ screens }));

    assert.equal(problems.length, 1);
    assert.match(
      problems[0] ?? "",
      /\/labels\/new renders <HelpLink> outside a TitleRow/u
    );
  });

  it("reports a topic no screen has", async () => {
    const topics = {
      ...help().topics,
      "/tags": { page: LABELS_PAGE },
    };

    const problems = await findProblems(help({ topics }), inventory());

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /\/tags names no screen/u);
  });

  it("reports a page or an anchor a locale does not have", async () => {
    const topics = {
      "/labels": { page: "4-console/1-catalog/9-tags.md" },
      "/labels/new": {
        page: LABELS_PAGE,
        section: { en: "creating-a-label", ja: "creating-a-label" },
      },
    };

    const problems = await findProblems(help({ topics }), inventory());

    assert.deepEqual(
      problems.map((problem) => problem.split(",")[0]),
      [
        "/labels leads to docs/en/4-console/1-catalog/9-tags.md",
        "/labels leads to docs/ja/4-console/1-catalog/9-tags.md",
        "/labels/new leads to #creating-a-label on docs/ja/4-console/1-catalog/3-labels.md",
      ]
    );
  });

  it("reports a section without an anchor for each locale", async () => {
    const topics = {
      ...help().topics,
      "/labels/new": {
        page: LABELS_PAGE,
        section: { en: "creating-a-label" },
      },
    };

    const problems = await findProblems(help({ topics }), inventory());

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /names one for each of en, ja/u);
  });

  it("reports locales that differ from the trees under docs/", async () => {
    const problems = await findProblems(
      help(),
      inventory({ docLocales: ["en", "ja", "ko"] })
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /has a tree for en, ja, ko/u);
  });
});
