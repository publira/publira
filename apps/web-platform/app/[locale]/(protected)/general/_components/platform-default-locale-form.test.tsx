// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformDefaultLocaleForm } from "./platform-default-locale-form";

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

afterEach(() => {
  cleanup();
});

describe("PlatformDefaultLocaleForm", () => {
  it("shows the saved default language as selected", async () => {
    render(
      await PlatformDefaultLocaleForm({
        initialDefaultLocale: "en",
      })
    );

    const trigger = screen.getByLabelText("Default language");

    expect(trigger.textContent).toContain("English");
    expect(trigger).toHaveProperty("disabled", false);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Save default language",
      }).disabled
    ).toBe(false);
  });

  it("disables editing and shows the reason when loading fails", async () => {
    render(
      await PlatformDefaultLocaleForm({
        initialDefaultLocale: "ja",
        loadErrorMessage: "Could not load the platform settings.",
      })
    );

    expect(screen.getByLabelText("Default language")).toHaveProperty(
      "disabled",
      true
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Save default language",
      }).disabled
    ).toBe(true);
    expect(
      screen.getByText(/Could not load the platform settings\./u)
    ).toBeDefined();
    expect(
      screen.getByText(
        /Saving would overwrite the current setting\. Reload first, then change it\./u
      )
    ).toBeDefined();
  });
});
