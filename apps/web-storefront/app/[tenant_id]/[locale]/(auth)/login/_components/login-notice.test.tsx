// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { Locale, MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOGIN_NOTICES } from "#lib/login-notice";

import { LoginNoticeMessage, LoginNoticeText } from "./login-notice";

/** The locale the mocked `<Message>` words its key in, set per test. */
let mockLocale: Locale = "en";

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog of the locale under test.
vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog(mockLocale), mockLocale)(message),
}));

afterEach(cleanup);

describe("LoginNoticeText", () => {
  it.each(["en", "ja"] as const)(
    "words every notice from the %s catalog",
    (locale) => {
      mockLocale = locale;

      for (const notice of LOGIN_NOTICES) {
        const { container, unmount } = render(
          <LoginNoticeText notice={notice} />
        );

        expect(container.textContent, notice).toMatch(/\S/u);
        unmount();
      }
    }
  );
});

describe("LoginNoticeMessage", () => {
  it("reports a refused sign-in as an error", () => {
    mockLocale = "en";

    render(<LoginNoticeMessage notice="login_failed" />);

    expect(
      screen.getByText(
        bindMessages(
          sharedCatalog("en"),
          "en"
        )("storefront.auth.errors.login_failed")
      )
    ).toBeTruthy();
  });
});
