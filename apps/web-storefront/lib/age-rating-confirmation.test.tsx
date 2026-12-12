// @vitest-environment jsdom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  AgeRatingConfirmationProvider,
  useConfirmedAgeRating,
} from "./age-rating-confirmation";

const COOKIE_NAME = "publira_web_storefront_age_rating";

const wrapper = ({ children }: { children: ReactNode }) => (
  <AgeRatingConfirmationProvider cookieName={COOKIE_NAME}>
    {children}
  </AgeRatingConfirmationProvider>
);

const OTHER_COOKIE_NAME = `${COOKIE_NAME}-other`;

/** Plays the `Set-Cookie` the confirmation leaves in the browser. */
const setCookie = (name: string, value: string) => {
  // oxlint-disable-next-line unicorn/no-document-cookie -- the test plays the browser the server writes to
  document.cookie = `${name}=${value}; Path=/`;
};

afterEach(() => {
  cleanup();
  setCookie(COOKIE_NAME, "; Max-Age=0");
  setCookie(OTHER_COOKIE_NAME, "; Max-Age=0");
});

describe("useConfirmedAgeRating", () => {
  it("Reads nothing confirmed while the browser holds no cookie", () => {
    const { result } = renderHook(useConfirmedAgeRating, { wrapper });

    expect(result.current).toStrictEqual({ unknown: false });
  });

  it("Reads what the confirmation cookie holds", () => {
    setCookie(COOKIE_NAME, "r18.unknown");

    const { result } = renderHook(useConfirmedAgeRating, { wrapper });

    expect(result.current).toStrictEqual({ named: "r18", unknown: true });
  });

  it("Reads only the cookie it was named", () => {
    setCookie(OTHER_COOKIE_NAME, "r18");

    const { result } = renderHook(useConfirmedAgeRating, { wrapper });

    expect(result.current).toStrictEqual({ unknown: false });
  });

  it("Refuses to read without the provider that names the cookie", () => {
    expect(() => renderHook(useConfirmedAgeRating)).toThrow(
      "AgeRatingConfirmationProvider is required."
    );
  });
});
