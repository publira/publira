// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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

/** Gives the browser the `cookieStore` that jsdom does not have. */
const stubCookieStore = () => {
  const cookieStore = new EventTarget();
  vi.stubGlobal("cookieStore", cookieStore);

  return cookieStore;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it("Follows a confirmation made in another tab", () => {
    const cookieStore = stubCookieStore();
    const { result } = renderHook(useConfirmedAgeRating, { wrapper });
    expect(result.current).toStrictEqual({ unknown: false });

    setCookie(COOKIE_NAME, "r18");
    act(() => {
      cookieStore.dispatchEvent(new Event("change"));
    });

    expect(result.current).toStrictEqual({ named: "r18", unknown: false });
  });

  it("Stops following the cookie once the reading component is gone", () => {
    const cookieStore = stubCookieStore();
    const add = vi.spyOn(cookieStore, "addEventListener");
    const remove = vi.spyOn(cookieStore, "removeEventListener");
    const { unmount } = renderHook(useConfirmedAgeRating, { wrapper });
    expect(add).toHaveBeenCalledOnce();

    unmount();

    expect(remove.mock.calls).toStrictEqual(add.mock.calls);
  });

  it("Reads the cookie again on a render in a browser that announces no change", () => {
    const { rerender, result } = renderHook(useConfirmedAgeRating, { wrapper });
    expect(result.current).toStrictEqual({ unknown: false });

    setCookie(COOKIE_NAME, "r15");
    rerender();

    expect(result.current).toStrictEqual({ named: "r15", unknown: false });
  });

  it("Refuses to read without the provider that names the cookie", () => {
    expect(() => renderHook(useConfirmedAgeRating)).toThrow(
      "AgeRatingConfirmationProvider is required."
    );
  });
});
