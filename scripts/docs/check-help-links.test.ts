import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { HelpAnchors, Inventory } from "./check-help-links.ts";
import { documentPath, findProblems } from "./check-help-links.ts";

const LABELS_FILE = "4-console/1-catalog/3-labels.md";

const documentation = new Map([
  [`en/${LABELS_FILE}`, ["creating-a-label", "on-the-site"]],
  [`ja/${LABELS_FILE}`, ["レーベルの作成", "サイトでの表示"]],
]);

const titleRow = (href: string): string =>
  `<ConsolePage.TitleRow><ConsolePage.Title>Labels</ConsolePage.Title><ConsoleHelpLink href="${href}"><Message message="admin.labels.title" /></ConsoleHelpLink></ConsolePage.TitleRow>`;

const inventory = (overrides: Partial<Inventory> = {}): Inventory => ({
  docLocales: ["en", "ja"],
  documents: new Map([["/console/catalog/labels", LABELS_FILE]]),
  headings: (locale, file) =>
    Promise.resolve(documentation.get(`${locale}/${file}`) ?? null),
  screens: new Map([
    ["(protected)/labels/page.tsx", titleRow("/console/catalog/labels")],
    [
      "(protected)/labels/new/page.tsx",
      titleRow("/console/catalog/labels#creating-a-label"),
    ],
  ]),
  ...overrides,
});

const help = (overrides: Partial<HelpAnchors> = {}): HelpAnchors => ({
  anchors: {
    "/console/catalog/labels": { "creating-a-label": { ja: "レーベルの作成" } },
  },
  locales: ["en", "ja"],
  ...overrides,
});

const withScreen = (screen: string, source: string): Partial<Inventory> => {
  const screens = new Map(inventory().screens);
  screens.set(screen, source);

  return { screens };
};

describe("documentPath", () => {
  it("names a page by its path on the website", () => {
    assert.equal(documentPath(LABELS_FILE), "/console/catalog/labels");
    assert.equal(documentPath("4-console/index.md"), "/console");
  });
});

describe("findProblems", () => {
  it("passes when every screen links to a page and section every locale has", async () => {
    assert.deepEqual(await findProblems(help(), inventory()), []);
  });

  it("reports a screen without a Help link", async () => {
    const problems = await findProblems(
      help(),
      inventory(
        withScreen("(protected)/genres/page.tsx", "<ConsolePage.Root />")
      )
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /genres\/page\.tsx renders 0/u);
  });

  it("reports a Help link outside the title's row", async () => {
    const problems = await findProblems(
      help(),
      inventory(
        withScreen(
          "(protected)/labels/page.tsx",
          '<ConsolePage.TitleRow></ConsolePage.TitleRow><ConsoleHelpLink href="/console/catalog/labels">Labels</ConsoleHelpLink>'
        )
      )
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /outside a TitleRow/u);
  });

  it("reports a page the documentation does not have", async () => {
    const problems = await findProblems(
      help(),
      inventory(
        withScreen("(protected)/labels/page.tsx", titleRow("/console/labels"))
      )
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /\/console\/labels, which is no page/u);
  });

  it("reports a section a locale does not have or names no anchor for", async () => {
    const reworded = await findProblems(
      help({
        anchors: {
          "/console/catalog/labels": { "creating-a-label": { ja: "作成" } },
        },
      }),
      inventory()
    );

    assert.equal(reworded.length, 1);
    assert.match(reworded[0] ?? "", /#作成 on docs\/ja\//u);

    const untranslated = await findProblems(help({ anchors: {} }), inventory());

    assert.equal(untranslated.length, 1);
    assert.match(untranslated[0] ?? "", /names no anchor for ja/u);

    const english = await findProblems(
      help(),
      inventory(
        withScreen(
          "(protected)/labels/new/page.tsx",
          titleRow("/console/catalog/labels#creating")
        )
      )
    );

    assert.ok(
      english.some((problem) => /#creating on docs\/en\//u.test(problem))
    );
  });

  it("reports anchors no link uses", async () => {
    const problems = await findProblems(
      help({
        anchors: {
          "/console/catalog/labels": {
            "creating-a-label": { ja: "レーベルの作成" },
            "on-the-site": { ja: "サイトでの表示" },
          },
        },
      }),
      inventory()
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /#on-the-site serve no/u);
  });

  it("reports locales that differ from the trees under docs/", async () => {
    const problems = await findProblems(
      help(),
      inventory({ docLocales: ["en", "ja", "ko"] })
    );

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /List each tree/u);
  });
});
