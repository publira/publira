import type { Locale } from "@publira/i18n";

import manifest from "../package.json" with { type: "json" };
import help from "./help-topics.json" with { type: "json" };

/**
 * A console screen, named by its route below `[tenant_id]/[locale]` without
 * the route group, such as `/labels` or `/series/[series_id]`.
 * `scripts/check-help-links.ts` holds every `page.tsx` to an entry in
 * `help-topics.json` and to the `HelpLink` naming it.
 */
export type HelpTopic = keyof typeof help.topics;

interface HelpTarget {
  /** The page under `docs/<locale>/`, as `docs/README.md` names it. */
  page: string;
  /**
   * The anchor of the screen's heading on that page, per documentation
   * locale: a translated heading has an anchor of its own.
   */
  section?: Readonly<Record<string, string>>;
}

const DOCUMENTATION_ORIGIN = "https://www.publira.dev";

const ENTRY_NUMBER = /^[1-9]\d*-/u;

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

/** `4-console/1-catalog/3-labels.md` → `/console/catalog/labels`. */
const pagePath = (page: string): string =>
  page
    .replace(/\.md$/u, "")
    .split("/")
    .filter((segment) => segment !== "index")
    .map((segment) => `/${segment.replace(ENTRY_NUMBER, "")}`)
    .join("");

const isDocumentationLocale = (locale: string): boolean =>
  help.locales.includes(locale);

/**
 * Where a screen's Help link leads: its page, and its section when it has
 * one, in the console's display language and in the documentation of the
 * release this build is. English has no locale segment on the website, and a
 * display language the documentation is not written in reads English.
 */
export const helpUrl = (
  topic: HelpTopic,
  locale: Locale,
  version: string = manifest.version
): string => {
  const target: HelpTarget = help.topics[topic];
  const language = isDocumentationLocale(locale) ? locale : "en";
  const prefix = language === "en" ? "" : `/${language}`;

  const url = new URL(
    `${prefix}/docs/${documentationVersion(version)}${pagePath(target.page)}`,
    DOCUMENTATION_ORIGIN
  );

  const section = target.section?.[language];

  if (section) {
    url.hash = section;
  }

  return url.href;
};
