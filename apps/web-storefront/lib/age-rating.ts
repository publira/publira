import { SeriesAgeRating } from "@publira/api-client/public/types";
import { plainDateOrNull } from "@publira/utils";
import type { Metadata } from "next";

import type { TenantAgeVerification } from "./tenant";

/**
 * The ratings this build knows by name, on one ladder: `r18` covers `r15`.
 * They are what a birth date proves, what a ranking is kept for, and what a
 * badge names.
 */
export const NAMED_AGE_RATINGS = ["r15", "r18"] as const;

export type NamedAgeRating = (typeof NAMED_AGE_RATINGS)[number];

/**
 * Ratings a reader has to confirm before the pages open: a named one, or
 * `unknown`, a rating this build does not know. `unknown` sits off the ladder
 * and is covered only by its own confirmation. `all` and an unspecified rating
 * are not this: they carry no badge and no interstitial.
 */
export type RestrictedAgeRating = NamedAgeRating | "unknown";

/**
 * Map the RPC enum onto the rating a badge and a gate can branch on.
 * Unspecified and `all` become `undefined`, so a missing field cannot close a
 * series a tenant never rated. Any other value this build does not know
 * becomes `unknown`, so a rating added after this release cannot open as
 * unrestricted.
 */
export const toRestrictedAgeRating = (
  rating?: SeriesAgeRating | number
): RestrictedAgeRating | undefined => {
  switch (rating) {
    case undefined:
    case SeriesAgeRating.UNSPECIFIED:
    case SeriesAgeRating.ALL: {
      return undefined;
    }

    case SeriesAgeRating.R15: {
      return "r15";
    }

    case SeriesAgeRating.R18: {
      return "r18";
    }

    default: {
      return "unknown";
    }
  }
};

/**
 * Whether a named rating the reader already carries — confirmed in this
 * browser, or proven by their birth date — is enough for the one a series
 * does. `r18` covers `r15` as well; `r15` does not open an `r18` series, and
 * neither opens an `unknown` one.
 */
export const ageRatingSatisfiedBy = (
  required?: RestrictedAgeRating,
  held?: NamedAgeRating
): boolean => {
  if (!required) {
    return true;
  }

  if (!held || required === "unknown") {
    return false;
  }

  if (required === "r15") {
    return true;
  }

  return held === "r18";
};

/**
 * What this browser has confirmed on a tenant: the highest named rating, and,
 * apart from it, whether it has confirmed a rating this build does not know.
 * Neither covers the other: `unknown` is not on the ladder.
 */
export interface AgeRatingConfirmation {
  named?: NamedAgeRating;
  unknown: boolean;
}

/**
 * What a reader confirming `rating` has confirmed since, given `current`.
 * Confirming `r18` keeps covering `r15`, and confirming `r15` later does not
 * lower an `r18` already confirmed. `unknown` is recorded beside the named
 * rating and changes nothing about it.
 */
export const withConfirmedAgeRating = (
  current: AgeRatingConfirmation,
  rating: RestrictedAgeRating
): AgeRatingConfirmation => {
  if (rating === "unknown") {
    return { ...current, unknown: true };
  }

  return {
    ...current,
    named: current.named === "r18" || rating === "r18" ? "r18" : "r15",
  };
};

/**
 * Separates the parts of a stored confirmation: a cookie value cannot hold a
 * comma, a semicolon, or a space.
 */
const CONFIRMATION_SEPARATOR = ".";

const UNKNOWN_CONFIRMED = "unknown";

/** A confirmation as the cookie holds it: `r18`, `r15.unknown`, `unknown`. */
export const formatAgeRatingConfirmation = (
  confirmation: AgeRatingConfirmation
): string =>
  [confirmation.named, confirmation.unknown ? UNKNOWN_CONFIRMED : undefined]
    .filter((part) => part !== undefined)
    .join(CONFIRMATION_SEPARATOR);

/**
 * The confirmation a stored value holds. A part this build does not name is
 * skipped, so a value opens nothing it does not spell out.
 */
export const parseAgeRatingConfirmation = (
  value?: string
): AgeRatingConfirmation => {
  const parts = new Set(value?.split(CONFIRMATION_SEPARATOR));
  const unknown = parts.has(UNKNOWN_CONFIRMED);

  if (parts.has("r18")) {
    return { named: "r18", unknown };
  }

  if (parts.has("r15")) {
    return { named: "r15", unknown };
  }

  return { unknown };
};

/** Whether what this browser has confirmed is enough for `required`. */
export const ageRatingConfirmedBy = (
  required?: RestrictedAgeRating,
  confirmation?: AgeRatingConfirmation
): boolean =>
  required === "unknown"
    ? confirmation?.unknown === true
    : ageRatingSatisfiedBy(required, confirmation?.named);

/**
 * Whether the tenant's rule makes a reader prove an age for `rating`, as the
 * server's age gate decides it. A rating the rule does not cover, `unknown`
 * included, is left to the browser's own confirmation.
 */
export const ageVerificationCovers = (
  rule: TenantAgeVerification,
  rating?: RestrictedAgeRating
): boolean => {
  if (rating === "r18") {
    return rule !== "none";
  }

  if (rating === "r15") {
    return rule === "r15_and_r18";
  }

  return false;
};

/** Each rating's own number, so it and the age it demands cannot drift apart. */
const MINIMUM_AGE = { r15: 15, r18: 18 } as const satisfies Record<
  NamedAgeRating,
  number
>;

/**
 * The highest rating a reader born on `birthDate` carries on `today`, and
 * `undefined` when they are younger than either asks for. `today` is the
 * tenant's calendar day, as on the server (`age_gate.go`), so a birthday
 * arrives when the tenant's calendar says it does.
 */
export const provenAgeRating = (
  birthDate: string,
  today: Temporal.PlainDate
): NamedAgeRating | undefined => {
  const born = plainDateOrNull(birthDate);

  if (!born) {
    return undefined;
  }

  const { years } = today.since(born, { largestUnit: "year" });

  if (years >= MINIMUM_AGE.r18) {
    return "r18";
  }

  if (years >= MINIMUM_AGE.r15) {
    return "r15";
  }

  return undefined;
};

/** Spread onto a mapped record so all-ages series do not carry a blank field. */
export const withRestrictedAgeRating = <T extends object>(
  value: T,
  rating?: SeriesAgeRating | number
): T & { ageRating?: RestrictedAgeRating } => {
  const ageRating = toRestrictedAgeRating(rating);

  return ageRating ? { ...value, ageRating } : value;
};

/**
 * The `<meta name="rating" content="adult">` a rated work's own pages carry,
 * which is how Google asks a site to mark the pages SafeSearch should filter.
 *
 * Only the series page and its episode pages spread this. A page that lists
 * works mixes ratings, and labelling it would hand the classification back to
 * the whole storefront — the very thing marking page by page keeps confined to
 * the rated works.
 */
export const adultContentMetadata = (
  rating?: RestrictedAgeRating
): Pick<Metadata, "other"> => (rating ? { other: { rating: "adult" } } : {});
