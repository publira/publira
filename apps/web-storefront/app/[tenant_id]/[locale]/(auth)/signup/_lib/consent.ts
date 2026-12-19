import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { readConsentPageVersionIds } from "#lib/tenant";

/**
 * Whether the versions a form showed are the ones the tenant publishes now,
 * each named once: a version sent twice must not stand in for a page the form
 * never named.
 */
const sameVersions = (left: string[], right: string[]): boolean => {
  const leftIds = new Set(left);
  const rightIds = new Set(right);

  return (
    leftIds.size === left.length &&
    leftIds.size === rightIds.size &&
    left.every((id) => rightIds.has(id))
  );
};

/**
 * What the page versions a sign-up form showed come to against the ones the
 * tenant publishes now: the versions to send, a form to render again, or a
 * read that failed in a way the form can word.
 */
export type ConsentVersionCheck =
  | { kind: "current"; versionIds: string[] }
  | { kind: "changed" }
  | { error: unknown; kind: "unreadable" };

/**
 * Hold the versions a sign-up form showed against the published ones, for the
 * password and the provider sign-up alike.
 *
 * The versions to send are the published ones, and only while the form showed
 * exactly those: a reader who opened a link from the form read whatever was
 * published then, so older versions would record consent to text they were
 * never shown. A tenant that names no page any more asks for no consent, so
 * the versions a form showed before that are dropped rather than refused.
 */
export const checkConsentVersions = async (
  tenantId: string,
  locale: Locale,
  agreedPageVersionIds: string[]
): Promise<ConsentVersionCheck> => {
  let publishedVersionIds: string[];

  try {
    publishedVersionIds = await readConsentPageVersionIds(tenantId, locale);
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return { error, kind: "unreadable" };
  }

  if (
    publishedVersionIds.length > 0 &&
    !sameVersions(agreedPageVersionIds, publishedVersionIds)
  ) {
    return { kind: "changed" };
  }

  return { kind: "current", versionIds: publishedVersionIds };
};
