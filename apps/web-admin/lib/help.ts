import type { Locale } from "@publira/i18n";

import manifest from "../package.json" with { type: "json" };
import help from "./help-anchors.json" with { type: "json" };

/**
 * A page of the documentation as the website serves it in English, below
 * `/docs/<version>`, with the anchor of a heading on it when the link leads to
 * one section: `/console/catalog/labels#creating-a-label`.
 */
export type DocumentationPath = `/${string}`;

/**
 * The anchor each translation gives an English heading, by page: a
 * translated heading has an anchor of its own. `scripts/docs/check-help-links.ts`
 * holds every `ConsoleHelpLink` to a page and an anchor every locale has.
 */
const anchors: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>
> = help.anchors;

const DOCUMENTATION_ORIGIN = "https://www.publira.dev";

/**
 * The version segment of the documentation for a release: `v0.9` for every
 * `0.9.z`, which the website serves from the newest of them. A prerelease has
 * no versioned documentation, so it reads `next`, built from `main`.
 */
export const documentationVersion = (version: string): string => {
  const release = /^(?<major>\d+)\.(?<minor>\d+)\.\d+$/u.exec(version);

  return release?.groups
    ? `v${release.groups.major}.${release.groups.minor}`
    : "next";
};

const isDocumentationLocale = (locale: string): boolean =>
  help.locales.includes(locale);

/**
 * Where a documentation path leads in the console's display language and in
 * the documentation of the release this build is. English has no locale
 * segment on the website, and a display language the documentation is not
 * written in reads English.
 */
export const documentationUrl = (
  path: DocumentationPath,
  locale: Locale,
  version: string = manifest.version
): string => {
  const [page = path, section] = path.split("#");
  const language = isDocumentationLocale(locale) ? locale : "en";
  const prefix = language === "en" ? "" : `/${language}`;

  const url = new URL(
    `${prefix}/docs/${documentationVersion(version)}${page}`,
    DOCUMENTATION_ORIGIN
  );

  if (section) {
    url.hash =
      language === "en"
        ? section
        : (anchors[page]?.[section]?.[language] ?? "");
  }

  return url.href;
};
