/**
 * Fail when a tenant console screen has no Help link, or a Help link leads to
 * a page or a section the documentation does not have.
 *
 *     node scripts/check-help-links.ts
 *
 * `apps/web-admin/lib/help-topics.json` names, for every screen, the page under
 * `docs/<locale>/` that covers it and, where the screen is one part of a page,
 * the anchor of its heading in each locale. A screen is a `page.tsx` under
 * `[tenant_id]/[locale]`, named by its route without the route groups, and it
 * renders the `<HelpLink>` naming that route, beside its title in the
 * `TitleRow` of `ConsolePage` or `AuthScreen`. A new screen therefore fails here
 * until it has a link and a target, and so does a page that is renamed or a
 * heading that is reworded, in any locale, under a link that still names it.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { headingAnchors } from "./check-docs.ts";

const APP_ROOT = "apps/web-admin/app/[tenant_id]/[locale]";
const TOPICS_PATH = "apps/web-admin/lib/help-topics.json";
const DOCS = "docs";

interface Target {
  page: string;
  section?: Record<string, string>;
}

export interface HelpTopics {
  locales: string[];
  topics: Record<string, Target>;
}

/** What the check reads from the checkout, gathered before it judges any. */
export interface Inventory {
  /** Each documentation locale's tree, as the directories under `docs/`. */
  docLocales: string[];
  /** The headings' anchors of `docs/<locale>/<page>`, or `null` without one. */
  headings: (locale: string, page: string) => Promise<string[] | null>;
  /** Every screen's route, with the source of its `page.tsx`. */
  screens: Map<string, string>;
}

const HELP_LINK_TOPIC = /<HelpLink\b[^>]*?\btopic="(?<topic>[^"]*)"/gu;

const TITLE_ROW_OPEN = /<(?:ConsolePage|AuthScreen)\.TitleRow>/gu;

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

const ROUTE_GROUP = /^\(.*\)$/u;

/** `(protected)/labels/new/page.tsx` → `/labels/new`. */
export const screenRoute = (file: string): string =>
  `/${file
    .split("/")
    .slice(0, -1)
    .filter((segment) => !ROUTE_GROUP.test(segment))
    .join("/")}`;

const listPages = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });

  return entries
    .filter((entry) => entry.isFile() && entry.name === "page.tsx")
    .map((entry) =>
      path
        .relative(directory, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    );
};

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((member) => b.includes(member));

const checkScreen = (route: string, source: string): string[] => {
  const links = [...source.matchAll(HELP_LINK_TOPIC)];
  const topics = links.map((match) => match.groups?.topic);

  if (topics.length === 0) {
    return [
      `The screen ${route} renders no <HelpLink>. Put one in its page header, naming topic="${route}".`,
    ];
  }

  if (topics.length > 1 || topics[0] !== route) {
    const named = topics.map((topic) => JSON.stringify(topic)).join(", ");

    return [
      `The screen ${route} renders <HelpLink> for ${named}. It renders one, naming topic="${route}".`,
    ];
  }

  if (!insideTitleRow(source, links[0]?.index ?? 0)) {
    return [
      `The screen ${route} renders <HelpLink> outside a TitleRow. Put it beside the title, in ConsolePage.TitleRow or AuthScreen.TitleRow.`,
    ];
  }

  return [];
};

const checkTarget = async (
  route: string,
  target: Target,
  locales: readonly string[],
  inventory: Inventory
): Promise<string[]> => {
  const problems: string[] = [];

  if (target.section && !sameMembers(Object.keys(target.section), locales)) {
    problems.push(
      `The section of ${route} names an anchor for ${Object.keys(target.section).join(", ")}. It names one for each of ${locales.join(", ")}.`
    );
  }

  const pages = await Promise.all(
    locales.map(
      async (locale) =>
        [locale, await inventory.headings(locale, target.page)] as const
    )
  );

  for (const [locale, anchors] of pages) {
    if (!anchors) {
      problems.push(
        `${route} leads to ${DOCS}/${locale}/${target.page}, which does not exist.`
      );
      continue;
    }

    const anchor = target.section?.[locale];

    if (anchor !== undefined && !anchors.includes(anchor)) {
      problems.push(
        `${route} leads to #${anchor} on ${DOCS}/${locale}/${target.page}, which no heading there produces. Name the anchor of the screen's heading on that page: ${anchors.join(", ")}.`
      );
    }
  }

  return problems;
};

/** Every way the screens and the topics disagree, as a sentence each. */
export const findProblems = async (
  help: HelpTopics,
  inventory: Inventory
): Promise<string[]> => {
  const problems: string[] = [];

  if (!sameMembers(help.locales, inventory.docLocales)) {
    problems.push(
      `The locales are ${help.locales.join(", ")}, but ${DOCS}/ has a tree for ${inventory.docLocales.join(", ")}. List each tree under ${DOCS}/.`
    );
  }

  for (const [route, source] of inventory.screens) {
    if (!Object.hasOwn(help.topics, route)) {
      problems.push(
        `The screen ${route} has no topic. Add it with the page, and the section where the screen is one part of a page, that covers it.`
      );
    }

    problems.push(...checkScreen(route, source));
  }

  const targets = Object.entries(help.topics).map(([route, target]) =>
    inventory.screens.has(route)
      ? checkTarget(route, target, help.locales, inventory)
      : [
          `The topic ${route} names no screen under ${APP_ROOT}. Remove it, or rename it after the screen's route.`,
        ]
  );

  for (const found of await Promise.all(targets)) {
    problems.push(...found);
  }

  return problems;
};

const takeInventory = async (): Promise<Inventory> => {
  const docEntries = await readdir(DOCS, { withFileTypes: true });
  const pages = await listPages(APP_ROOT);

  const screens = new Map(
    await Promise.all(
      pages.map(
        async (page) =>
          [
            screenRoute(page),
            await readFile(path.join(APP_ROOT, page), "utf-8"),
          ] as const
      )
    )
  );

  const cache = new Map<string, Promise<string[] | null>>();

  return {
    docLocales: docEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
    headings: (locale, page) => {
      const file = path.join(DOCS, locale, page);
      const cached = cache.get(file);

      if (cached) {
        return cached;
      }

      const read = readFile(file, "utf-8")
        .then(headingAnchors)
        .catch(() => null);

      cache.set(file, read);

      return read;
    },
    screens,
  };
};

const main = async (): Promise<void> => {
  // SAFETY: help-topics.json is this repository's own file, kept in this form;
  // a missing field fails the check below rather than passing it.
  const help = JSON.parse(await readFile(TOPICS_PATH, "utf-8")) as HelpTopics;
  const problems = await findProblems(help, await takeInventory());

  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(
        process.env.GITHUB_ACTIONS
          ? `::error file=${TOPICS_PATH}::${problem}`
          : `${TOPICS_PATH}: ${problem}`
      );
    }

    process.exitCode = 1;

    return;
  }

  console.log(
    `${TOPICS_PATH}: every tenant console screen has a Help link to a page and section the documentation has, in every locale.`
  );
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
