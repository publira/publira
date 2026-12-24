import { parseInstant } from "@publira/utils";

/** What a name is judged by: the banner's words, its link, and its window. */
interface NamedCampaignBanner {
  id: string;
  altText: string;
  linkUrl: string;
  startsAt: string;
  endsAt: string;
}

/** Why a screen reader's user could not tell where a banner leads by its name. */
export type CampaignBannerNameIssue =
  | { kind: "missing" }
  /** `linkUrl` is where the other banner of the same name leads. */
  | { kind: "repeated"; linkUrl: string };

/** Case, character width, and spacing are not heard, so they set no name apart. */
const spokenName = (altText: string): string =>
  altText.normalize("NFKC").replaceAll(/\s+/gu, " ").trim().toLowerCase();

/**
 * The link with the spellings of one address folded together, such as the case
 * of a host. The base stands in for the tenant's own site, which a path is on.
 */
const destination = (linkUrl: string): string =>
  URL.parse(linkUrl, "https://site.invalid")?.href ?? linkUrl;

const hasEnded = (
  banner: NamedCampaignBanner,
  now: Temporal.Instant
): boolean => {
  const end = parseInstant(banner.endsAt);

  return end !== null && Temporal.Instant.compare(end, now) <= 0;
};

/** Whether `first` starts before `second` ends; the windows are half-open. */
const startsBeforeEndOf = (
  first: NamedCampaignBanner,
  second: NamedCampaignBanner
): boolean => {
  const start = parseInstant(first.startsAt);
  const end = parseInstant(second.endsAt);

  return !(start && end) || Temporal.Instant.compare(start, end) < 0;
};

/**
 * What is wrong with the name `banner` is announced by, or `null`.
 *
 * A name is repeated only by a banner that leads elsewhere and is on air for
 * part of the same time, since a reader meets no two others side by side. An
 * unpublished banner is judged like a published one, so that its name can be
 * corrected before a reader hears it, and an ended one is not judged at all.
 */
export const campaignBannerNameIssue = (
  banner: NamedCampaignBanner,
  banners: readonly NamedCampaignBanner[],
  now: Temporal.Instant
): CampaignBannerNameIssue | null => {
  if (hasEnded(banner, now)) {
    return null;
  }

  const name = spokenName(banner.altText);

  if (!name) {
    return { kind: "missing" };
  }

  const namesake = banners.find(
    (other) =>
      other.id !== banner.id &&
      spokenName(other.altText) === name &&
      destination(other.linkUrl) !== destination(banner.linkUrl) &&
      !hasEnded(other, now) &&
      startsBeforeEndOf(banner, other) &&
      startsBeforeEndOf(other, banner)
  );

  return namesake ? { kind: "repeated", linkUrl: namesake.linkUrl } : null;
};
