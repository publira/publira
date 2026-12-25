import { unstable_rethrow as rethrow } from "next/navigation";

import {
  ageRatingConfirmedBy,
  ageRatingSatisfiedBy,
  provenAgeRating,
} from "./age-rating";
import type { NamedAgeRating, RestrictedAgeRating } from "./age-rating";
import { readAgeRatingConfirmation } from "./age-rating-confirmation-cookie";
import { getMe } from "./auth";
import { getTenantDisplayTimeZone } from "./tenant";

/**
 * The highest rating this reader's stored birth date carries, counted on the
 * tenant's calendar day. A failed read answers "nothing is proven", which
 * leaves the interstitial standing rather than taking a page down over it.
 */
export const getReaderProvenAgeRating = async (
  tenantId: string
): Promise<NamedAgeRating | undefined> => {
  try {
    const [me, timeZone] = await Promise.all([
      getMe(tenantId),
      getTenantDisplayTimeZone(tenantId),
    ]);

    const birthDate = me?.birthDate.trim();

    if (!birthDate) {
      return undefined;
    }

    return provenAgeRating(birthDate, Temporal.Now.plainDateISO(timeZone));
  } catch (error) {
    rethrow(error);
    console.warn("[web-storefront] getReaderProvenAgeRating failed", error);

    return undefined;
  }
};

/**
 * Whether this reader has a birth date on file, which is what separates "add
 * yours" from "not available for your age" on the age gate. A failed read
 * answers `false`, and that gate points at the settings screen either way.
 */
export const readerHasBirthDate = async (
  tenantId: string
): Promise<boolean> => {
  try {
    const me = await getMe(tenantId);

    return Boolean(me?.birthDate.trim());
  } catch (error) {
    rethrow(error);
    console.warn("[web-storefront] readerHasBirthDate failed", error);

    return false;
  }
};

/**
 * The rating a page rated `rating` still asks this reader to confirm, or
 * `undefined` when its body may be rendered for them: the page carries no
 * rating, this browser has confirmed it, or the reader's birth date proves it.
 *
 * A page renders its body only on `undefined`, so a reader who has not
 * confirmed is sent the interstitial alone. The browser's confirmation is
 * read first, which keeps a reader who has made it from a session read.
 */
export const ageRatingLeftToConfirm = async (
  tenantId: string,
  rating?: RestrictedAgeRating
): Promise<RestrictedAgeRating | undefined> => {
  if (
    !rating ||
    ageRatingConfirmedBy(rating, await readAgeRatingConfirmation())
  ) {
    return undefined;
  }

  return ageRatingSatisfiedBy(rating, await getReaderProvenAgeRating(tenantId))
    ? undefined
    : rating;
};
