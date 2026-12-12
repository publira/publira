// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { Locale, MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SETTINGS_NOTICES } from "#lib/settings-notice";

import { SettingsNoticeText } from "./settings-notice-text";

/** The locale the mocked `<Message>` words its key in, set per test. */
let mockLocale: Locale = "en";

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog of the locale under test.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog(mockLocale), mockLocale)(message, values),
}));

afterEach(cleanup);

describe("SettingsNoticeText", () => {
  it.each(["en", "ja"] as const)(
    "words every notice from the %s catalog",
    (locale) => {
      mockLocale = locale;

      for (const notice of SETTINGS_NOTICES) {
        const { container, unmount } = render(
          <SettingsNoticeText notice={notice} provider="google" />
        );

        expect(container.textContent, notice).toMatch(/\S/u);
        unmount();
      }
    }
  );

  it("names the provider a linked-account notice is about", () => {
    mockLocale = "en";

    const { container } = render(
      <SettingsNoticeText notice="linked_account_linked" provider="apple" />
    );

    expect(container.textContent).toBe(
      "Your Apple account was linked. You can now sign in with it."
    );
  });

  it("says nothing about a provider it was not given", () => {
    mockLocale = "en";

    const { container } = render(
      <SettingsNoticeText notice="linked_account_linked" provider="" />
    );

    expect(container.textContent).toBe("");
  });
});
