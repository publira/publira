"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { parseAgeRatingConfirmation } from "./age-rating";
import type { AgeRatingConfirmation } from "./age-rating";

const AgeRatingConfirmationCookieContext = createContext<string | null>(null);

/**
 * Hands the name of the confirmation cookie to the lists below that read it
 * in the browser. The `(site)` layout places it.
 */
export const AgeRatingConfirmationProvider = ({
  children,
  cookieName,
}: {
  children: ReactNode;
  cookieName: string;
}) => (
  <AgeRatingConfirmationCookieContext value={cookieName}>
    {children}
  </AgeRatingConfirmationCookieContext>
);

const readStoredValue = (cookieName: string): string => {
  for (const pair of document.cookie.split("; ")) {
    const separator = pair.indexOf("=");

    if (pair.slice(0, separator) === cookieName) {
      return pair.slice(separator + 1);
    }
  }

  return "";
};

/**
 * Follows the cookie in browsers that announce its changes, which covers a
 * confirmation made in another tab. Elsewhere it is read again whenever the
 * reading component renders.
 */
const subscribe = (onChange: () => void): (() => void) => {
  if (!("cookieStore" in window)) {
    return () => {
      // Nothing was subscribed.
    };
  }

  window.cookieStore.addEventListener("change", onChange);

  return () => {
    window.cookieStore.removeEventListener("change", onChange);
  };
};

/**
 * What this browser has confirmed, unconfirmed on the server and while the
 * page hydrates. A list that keeps one cached answer for every reader renders
 * its rated rows hidden on the server, so the markup is the same for every
 * reader and a rated cover never flashes on.
 */
export const useConfirmedAgeRating = (): AgeRatingConfirmation => {
  const cookieName = useContext(AgeRatingConfirmationCookieContext);

  if (cookieName === null) {
    throw new Error("AgeRatingConfirmationProvider is required.");
  }

  const value = useSyncExternalStore(
    subscribe,
    () => readStoredValue(cookieName),
    () => ""
  );

  return parseAgeRatingConfirmation(value);
};
