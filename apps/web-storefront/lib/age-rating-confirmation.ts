"use client";

import { useEffect, useState } from "react";

import type {
  AgeRatingConfirmation,
  NamedAgeRating,
  RestrictedAgeRating,
} from "./age-rating";
import { NAMED_AGE_RATINGS } from "./age-rating";

/**
 * Per-tenant key: the public site serves every tenant from one origin, and a
 * confirmation is a statement on that site, not a fact about the browser.
 */
const storageKey = (tenantId: string): string =>
  `publira.age-rating.confirmation.${tenantId}`;

/**
 * A confirmation of a rating this build does not know, kept under a key of its
 * own so the named rating's value stays one a previous release can read.
 */
const unknownStorageKey = (tenantId: string): string =>
  `publira.age-rating.unknown-confirmation.${tenantId}`;

const UNKNOWN_CONFIRMED = "confirmed";

/** Same-tab signal. `storage` only fires in other tabs. */
const CONFIRMATION_EVENT = "publira:age-rating-confirmation";

const UNCONFIRMED: AgeRatingConfirmation = { unknown: false };

const isNamedAgeRating = (value: string | null): value is NamedAgeRating =>
  value !== null && NAMED_AGE_RATINGS.some((rating) => rating === value);

export const readConfirmedAgeRating = (
  tenantId: string
): AgeRatingConfirmation => {
  const id = tenantId.trim();

  if (!id || typeof window === "undefined") {
    return UNCONFIRMED;
  }

  try {
    const named = window.localStorage.getItem(storageKey(id));

    const unknown =
      window.localStorage.getItem(unknownStorageKey(id)) === UNKNOWN_CONFIRMED;

    return isNamedAgeRating(named) ? { named, unknown } : { unknown };
  } catch {
    // Private mode and blocked storage are an unconfirmed reader, not a crash.
    return UNCONFIRMED;
  }
};

/**
 * Remember that this browser has confirmed `rating` on this tenant, and return
 * what it has confirmed since. Confirming `r18` keeps covering `r15`;
 * confirming `r15` later does not lower an `r18` already stored. `unknown` is
 * recorded beside the named rating and changes nothing about it.
 */
export const writeConfirmedAgeRating = (
  tenantId: string,
  rating: RestrictedAgeRating
): AgeRatingConfirmation | undefined => {
  const id = tenantId.trim();

  if (!id || typeof window === "undefined") {
    return undefined;
  }

  const current = readConfirmedAgeRating(id);
  let next: AgeRatingConfirmation;

  try {
    if (rating === "unknown") {
      window.localStorage.setItem(unknownStorageKey(id), UNKNOWN_CONFIRMED);
      next = { ...current, unknown: true };
    } else {
      const named = current.named === "r18" || rating === "r18" ? "r18" : "r15";

      window.localStorage.setItem(storageKey(id), named);
      next = { ...current, named };
    }
  } catch {
    return current;
  }

  window.dispatchEvent(new Event(CONFIRMATION_EVENT));

  return next;
};

/**
 * What this browser has confirmed, starting unconfirmed until `localStorage`
 * can be read. That first paint is what the server renders, so the markup it
 * sends puts the interstitial where a rated body would be.
 *
 * The Effect is a sync with storage — an external system — rather than a
 * props-to-state copy.
 */
export const useConfirmedAgeRating = (
  tenantId: string
): AgeRatingConfirmation => {
  const [confirmed, setConfirmed] =
    useState<AgeRatingConfirmation>(UNCONFIRMED);

  useEffect(() => {
    const sync = () => {
      setConfirmed(readConfirmedAgeRating(tenantId));
    };

    sync();
    window.addEventListener(CONFIRMATION_EVENT, sync);
    window.addEventListener("storage", sync);

    return () => {
      window.removeEventListener(CONFIRMATION_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [tenantId]);

  return confirmed;
};
