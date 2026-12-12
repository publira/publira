import {
  profileCookieName,
  secureCookies,
} from "@publira/web-session/cookie-name";
import { cookies } from "next/headers";

import {
  formatAgeRatingConfirmation,
  parseAgeRatingConfirmation,
} from "./age-rating";
import type { AgeRatingConfirmation } from "./age-rating";

/**
 * The age ratings this browser has confirmed on the tenant's site, in the form
 * `formatAgeRatingConfirmation` writes.
 *
 * The server reads it to decide whether a rated page is rendered with its body
 * or with the interstitial in its place, so a browser that has not confirmed
 * is sent neither the body's markup nor its RSC payload. Lists that keep one
 * cached answer for every reader read it in the browser instead, so it is not
 * `HttpOnly`, and the name reaches them through
 * `AgeRatingConfirmationProvider`: `profileCookieName` reads
 * `PUBLIRA_COOKIE_SUFFIX`, which only the server has.
 *
 * A host resolves to one tenant and the cookie names no `Domain`, so each
 * tenant's site keeps a confirmation of its own.
 */
export const AGE_RATING_CONFIRMATION_COOKIE = profileCookieName(
  "publira_web_storefront_age_rating"
);

/** A year, the age of the other preferences a reader leaves on the site. */
const AGE_RATING_CONFIRMATION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export const readAgeRatingConfirmation =
  async (): Promise<AgeRatingConfirmation> => {
    const cookieStore = await cookies();

    return parseAgeRatingConfirmation(
      cookieStore.get(AGE_RATING_CONFIRMATION_COOKIE)?.value
    );
  };

export const setAgeRatingConfirmation = async (
  confirmation: AgeRatingConfirmation
): Promise<void> => {
  const cookieStore = await cookies();
  cookieStore.set({
    httpOnly: false,
    maxAge: AGE_RATING_CONFIRMATION_MAX_AGE_SECONDS,
    name: AGE_RATING_CONFIRMATION_COOKIE,
    path: "/",
    sameSite: "lax",
    secure: secureCookies(),
    value: formatAgeRatingConfirmation(confirmation),
  });
};
