/**
 * Fail when a screen of the tenant console or the Platform Console has no Help
 * link, or a Help link leads to a page or a section the documentation does not
 * have.
 *
 *     pnpm help-links:check
 *
 * A screen is a `page.tsx` under the console's `[locale]` segment, and it
 * renders one `<ConsoleHelpLink>` beside its title, in the `TitleRow` of
 * `ConsolePage` or `AuthScreen`. Its `href` is the English page on the website
 * and, where the screen is one part of a page, the anchor of its heading there;
 * the console's `lib/help-anchors.json` gives that anchor in each translation.
 * A new screen therefore fails here until it has a link, and so does a page
 * that is renamed or a heading that is reworded, in any locale, under a link
 * that still names it.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { annotationCommand } from "../shared/workflow-command.ts";
import { headingAnchors } from "./check-docs.ts";

const DOCS = "docs";

/** A console whose every screen links to its documentation. */
interface HelpConsole {
  name: string;
  /** The directory whose every `page.tsx` below it is a screen. */
  appRoot: string;
  /** Its anchors, in the form of `HelpAnchors`. */
  anchorsPath: string;
}

const CONSOLES: readonly HelpConsole[] = [
  {
    anchorsPath: "apps/web-admin/lib/help-anchors.json",
    appRoot: "apps/web-admin/app/[tenant_id]/[locale]",
    name: "tenant console",
  },
  {
    anchorsPath: "apps/web-platform/lib/help-anchors.json",
    appRoot: "apps/web-platform/app/[locale]",
    name: "Platform Console",
  },
];

export interface HelpAnchors {
  locales: string[];
  /** By page, the anchor of an English heading in each other locale. */
  anchors: Record<string, Record<string, Record<string, string>>>;
}

/** What the check reads from the checkout, gathered before it judges any. */
export interface Inventory {
  /** Each documentation locale's tree, as the directories under `docs/`. */
  docLocales: string[];
  /** Each page the website serves, by its path, with its file under a tree. */
  documents: Map<string, string>;
  /** The headings' anchors of `docs/<locale>/<file>`, or `null` without one. */
  headings: (locale: string, file: string) => Promise<string[] | null>;
  /** Every screen's `page.tsx`, below the app root, with its source. */
  screens: Map<string, string>;
}

const HELP_LINK_HREF = /<ConsoleHelpLink\b[^>]*?\bhref="(?<href>[^"]*)"/gu;

const TITLE_ROW_OPEN = /<(?:ConsolePage|AuthScreen)\.TitleRow>/gu;

const ENTRY_NUMBER = /^[1-9]\d*-/u;

/** `4-console/1-catalog/3-labels.md` → `/console/catalog/labels`. */
export const documentPath = (file: string): string =>
  file
    .replace(/\.md$/u, "")
    .split("/")
    .filter((segment) => segment !== "index")
    .map((segment) => `/${segment.replace(ENTRY_NUMBER, "")}`)
    .join("");

/** Whether the source opens a `TitleRow` before `index` and leaves it open. */
const insideTitleRow = (source: string, index: number): boolean => {
  const opening = [...source.slice(0, index).matchAll(TITLE_ROW_OPEN)].at(-1);

  return (
    opening !== undefined &&
    !source
      .slice(opening.index + opening[0].length, index)
      .includes(opening[0].replace("<", "</"))
  );
};

const listFiles = async (
  directory: string,
  accept: (name: string) => boolean
): Promise<string[]> => {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });

  return entries
    .filter((entry) => entry.isFile() && accept(entry.name))
    .map((entry) =>
      path
        .relative(directory, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    );
};

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((member) => b.includes(member));

/** The screen's one `href`, or why it has none. */
const screenLink = (
  screen: string,
  source: string
): { href: string } | { problem: string } => {
  const links = [...source.matchAll(HELP_LINK_HREF)];

  if (links.length !== 1) {
    return {
      problem: `${screen} renders ${links.length} <ConsoleHelpLink>. It renders one, beside its title, naming the documentation that covers the screen.`,
    };
  }

  const [link] = links;

  if (!link || !insideTitleRow(source, link.index)) {
    return {
      problem: `${screen} renders <ConsoleHelpLink> outside a TitleRow. Put it beside the title, in ConsolePage.TitleRow or AuthScreen.TitleRow.`,
    };
  }

  return { href: link.groups?.href ?? "" };
};

const checkLink = async (
  screen: string,
  href: string,
  help: HelpAnchors,
  inventory: Inventory
): Promise<string[]> => {
  const [page = href, section] = href.split("#");
  const file = inventory.documents.get(page);

  if (file === undefined) {
    return [
      `${screen} leads to ${page}, which is no page of ${DOCS}/en/. Name the page's path on the website, such as /console/catalog/labels.`,
    ];
  }

  const found = await Promise.all(
    help.locales.map(
      async (locale) =>
        [locale, await inventory.headings(locale, file)] as const
    )
  );

  return found.flatMap(([locale, anchors]) => {
    if (!anchors) {
      return [
        `${screen} leads to ${DOCS}/${locale}/${file}, which does not exist.`,
      ];
    }

    if (section === undefined) {
      return [];
    }

    const anchor =
      locale === "en" ? section : help.anchors[page]?.[section]?.[locale];

    if (anchor === undefined) {
      return [
        `${screen} leads to #${section} on ${page}, which names no anchor for ${locale}. Add it under anchors["${page}"]["${section}"]["${locale}"].`,
      ];
    }

    return anchors.includes(anchor)
      ? []
      : [
          `${screen} leads to #${anchor} on ${DOCS}/${locale}/${file}, which no heading there produces. Name the anchor of the screen's heading on that page: ${anchors.join(", ")}.`,
        ];
  });
};

/** Every way the screens, the anchors, and the documentation disagree. */
export const findProblems = async (
  help: HelpAnchors,
  inventory: Inventory
): Promise<string[]> => {
  const problems: string[] = [];

  if (!sameMembers(help.locales, inventory.docLocales)) {
    problems.push(
      `The locales are ${help.locales.join(", ")}, but ${DOCS}/ has a tree for ${inventory.docLocales.join(", ")}. List each tree under ${DOCS}/.`
    );
  }

  const links: { href: string; screen: string }[] = [];

  for (const [screen, source] of inventory.screens) {
    const link = screenLink(screen, source);

    if ("problem" in link) {
      problems.push(link.problem);
    } else {
      links.push({ href: link.href, screen });
    }
  }

  const checked = await Promise.all(
    links.map(({ href, screen }) => checkLink(screen, href, help, inventory))
  );

  problems.push(...checked.flat());

  const used = new Set(links.map(({ href }) => href));

  for (const [page, sections] of Object.entries(help.anchors)) {
    for (const section of Object.keys(sections)) {
      if (!used.has(`${page}#${section}`)) {
        problems.push(
          `The anchors of ${page}#${section} serve no <ConsoleHelpLink>. Remove them.`
        );
      }
    }
  }

  return problems;
};

const takeInventory = async (appRoot: string): Promise<Inventory> => {
  const docEntries = await readdir(DOCS, { withFileTypes: true });
  const pages = await listFiles(appRoot, (name) => name === "page.tsx");

  const documents = await listFiles(path.join(DOCS, "en"), (name) =>
    name.endsWith(".md")
  );

  const screens = new Map(
    await Promise.all(
      pages.map(
        async (page) =>
          [page, await readFile(path.join(appRoot, page), "utf-8")] as const
      )
    )
  );

  const cache = new Map<string, Promise<string[] | null>>();

  return {
    docLocales: docEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
    documents: new Map(documents.map((file) => [documentPath(file), file])),
    headings: (locale, file) => {
      const target = path.join(DOCS, locale, file);
      const cached = cache.get(target);

      if (cached) {
        return cached;
      }

      const read = readFile(target, "utf-8")
        .then(headingAnchors)
        .catch(() => null);

      cache.set(target, read);

      return read;
    },
    screens,
  };
};

const checkConsole = async ({
  anchorsPath,
  appRoot,
  name,
}: HelpConsole): Promise<boolean> => {
  // SAFETY: help-anchors.json is this repository's own file, kept in this
  // form; a missing field fails the check below rather than passing it.
  const help = JSON.parse(await readFile(anchorsPath, "utf-8")) as HelpAnchors;
  const problems = await findProblems(help, await takeInventory(appRoot));

  for (const problem of problems) {
    console.error(
      process.env.GITHUB_ACTIONS
        ? annotationCommand("error", { file: anchorsPath, message: problem })
        : `${anchorsPath}: ${problem}`
    );
  }

  if (problems.length === 0) {
    console.log(
      `${anchorsPath}: every ${name} screen has a Help link to a page and section the documentation has, in every locale.`
    );
  }

  return problems.length === 0;
};

const main = async (): Promise<void> => {
  const passed = await Promise.all(CONSOLES.map(checkConsole));

  if (passed.includes(false)) {
    process.exitCode = 1;
  }
};

if (process.argv[1] === import.meta.filename) {
  // Every path here is relative to the repository's root, and Turborepo starts
  // the check in its package's directory.
  process.chdir(path.resolve(import.meta.dirname, "../.."));
  await main();
}
