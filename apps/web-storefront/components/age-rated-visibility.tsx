"use client";

import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { ageRatingConfirmedBy } from "#lib/age-rating";
import type { RestrictedAgeRating } from "#lib/age-rating";
import { useConfirmedAgeRating } from "#lib/age-rating-confirmation";

/**
 * Hides a rated series until this browser has confirmed that rating.
 *
 * Home modules and search render every row the cached read returned, and this
 * is what drops the rated ones for a first-time visitor: filtering on the
 * server would fork the cache per reader, so the confirmation cookie is read
 * in the browser here. The first paint matches SSR: unconfirmed, so a rated
 * cover never flashes on.
 */
export const AgeRatedVisibility = ({
  children,
  rating,
}: {
  children: ReactNode;
  rating?: RestrictedAgeRating;
}) => {
  const confirmed = useConfirmedAgeRating();

  if (!ageRatingConfirmedBy(rating, confirmed)) {
    return null;
  }

  return children;
};

/**
 * What a page shows in place of the series an {@link AgeRatedVisibility} of the
 * same rating hides: exactly one of the two renders at any time.
 */
export const AgeRatedStandIn = ({
  children,
  rating,
}: {
  children: ReactNode;
  rating?: RestrictedAgeRating;
}) => {
  const confirmed = useConfirmedAgeRating();

  if (ageRatingConfirmedBy(rating, confirmed)) {
    return null;
  }

  return children;
};

/**
 * Search keeps every hit in the cached page, so a first-time visitor can land
 * on an empty-looking list. This sentence is what says the missing rows are
 * rated, not missing.
 */
export const AgeRatedHiddenNotice = ({
  ratings,
}: {
  ratings: (RestrictedAgeRating | undefined)[];
}) => {
  const confirmed = useConfirmedAgeRating();

  const hidden = ratings.some(
    (rating) => !ageRatingConfirmedBy(rating, confirmed)
  );

  if (!hidden) {
    return null;
  }

  return (
    <p className="text-sm text-muted-foreground">
      <ClientMessage message="storefront.search.age_rated_hidden" />
    </p>
  );
};
