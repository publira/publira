// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { Locale, MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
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

// The locale prefix comes from the route tree, which a unit render has none of.
vi.mock("#components/locale-link", () => ({
  LocaleLink: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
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

  it("points a suspended account to the contact form", () => {
    mockLocale = "en";

    render(<LoginNoticeMessage notice="account_suspended" />);

    const t = bindMessages(sharedCatalog("en"), "en");

    expect(
      screen.getByText(t("storefront.auth.errors.account_suspended"))
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", {
          name: t("storefront.auth.errors.account_suspended_contact"),
        })
        .getAttribute("href")
    ).toBe("/contact");
  });
});
