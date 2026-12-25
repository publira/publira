import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import manifest from "../package.json" with { type: "json" };
import { SHARED_READ_CACHE_LIFE, apiClient } from "./api-client";
import help from "./help-anchors.json" with { type: "json" };
import { toHelpLinkPolicy } from "./help-link-policy";
import type { HelpLinkPolicy } from "./help-link-policy-shared";
import { platformSettingsCacheTag } from "./platform-settings";
import { platformSetupStatusCacheTag } from "./setup-status";

/**
 * A page of the documentation as the website serves it in English, below
 * `/docs/<version>`, with the anchor of a heading on it when the link leads to
 * one section: `/operations/tenants#creating-a-tenant`.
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
 * Where a documentation path leads under the installation's Help policy, in
 * the console's display language and the documentation of the release this
 * build is, or `null` when the policy turns Help off.
 *
 * The official documentation has no locale segment for English. A custom base
 * is followed by the language, the release, and the page, for every language
 * alike, and is the only place a link leads to in that mode: a page the copy is
 * missing answers whatever its host answers, rather than sending the operator
 * to the official documentation.
 */
export const documentationUrl = (
  path: DocumentationPath,
  locale: Locale,
  policy: HelpLinkPolicy,
  version: string = manifest.version
): string | null => {
  if (policy.mode === "disabled") {
    return null;
  }

  const [page = path, section] = path.split("#");
  const language = isDocumentationLocale(locale) ? locale : "en";
  const release = documentationVersion(version);

  const anchor =
    section === undefined || language === "en"
      ? section
      : anchors[page]?.[section]?.[language];

  const fragment = anchor ? `#${encodeURIComponent(anchor)}` : "";

  if (policy.mode === "custom") {
    const base = policy.customBaseUrl.endsWith("/")
      ? policy.customBaseUrl.slice(0, -1)
      : policy.customBaseUrl;

    return `${base}/${language}/${release}${page}${fragment}`;
  }

  const prefix = language === "en" ? "" : `/${language}`;

  return `${DOCUMENTATION_ORIGIN}${prefix}/docs/${release}${page}${fragment}`;
};

/**
 * The saved Help policy, or `null` before the platform is set up, when there
 * is none to follow, and when it cannot be read. Saving the platform's settings
 * and finishing setup both change it, so it is tagged for both.
 */
export const readHelpLinkPolicy = async (): Promise<HelpLinkPolicy | null> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformSettingsCacheTag, platformSetupStatusCacheTag);

  try {
    const response = await apiClient.setup.checkSetupStatus({});

    // Before setup the server answers the official default, which no one has
    // chosen yet, so there is no policy to follow. That answer is kept: setup
    // clears the tag when it ends, and a stale entry a revalidation left would
    // otherwise go on answering for it.
    if (!response.setupCompleted) {
      return null;
    }

    const policy = toHelpLinkPolicy(response.helpLinkPolicy);

    if (policy === undefined) {
      dropFailedCacheEntry();

      return null;
    }

    return policy;
  } catch {
    // A cache fill must not throw. A Help link is chrome the screen does
    // without, so a failed read only leaves it out, and is not kept.
    dropFailedCacheEntry();

    return null;
  }
};
