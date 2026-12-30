// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformDefaultCurrencyForm } from "./platform-default-currency-form";

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

afterEach(() => {
  cleanup();
});

const saveButton = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Save default currency",
  });

const postedCurrency = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[name="default_currency"]');

describe("PlatformDefaultCurrencyForm", () => {
  it("shows the saved default currency and lets it change", async () => {
    const { container } = render(
      await PlatformDefaultCurrencyForm({
        initialDefaultCurrency: "JPY",
        locked: false,
      })
    );

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Default currency",
    });

    expect(input.value).toBe("Japanese Yen (JPY)");
    expect(input.disabled).toBe(false);
    expect(postedCurrency(container)?.value).toBe("JPY");
    expect(saveButton().disabled).toBe(false);
    expect(
      screen.getByText(
        "Search by name or by ISO 4217 code (for example USD). A tenant that has saved Payment settings keeps the currency saved there."
      )
    ).toBeDefined();
  });

  it("shows a locked currency read-only with the reason, and posts none", async () => {
    const { container } = render(
      await PlatformDefaultCurrencyForm({
        initialDefaultCurrency: "JPY",
        locked: true,
      })
    );

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Default currency",
    });

    expect(input.value).toBe("Japanese Yen (JPY)");
    expect(input.disabled).toBe(true);
    expect(postedCurrency(container)).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(
      screen.getByText(
        "The default currency cannot change now that a tenant that sells in it has a purchase, since every price and sale of that tenant is an amount in it."
      )
    ).toBeDefined();
  });

  it("disables editing and shows the reason when loading fails", async () => {
    render(
      await PlatformDefaultCurrencyForm({
        loadErrorMessage: "Could not load the platform settings.",
        locked: false,
      })
    );

    expect(
      screen.getByRole<HTMLInputElement>("combobox", {
        name: "Default currency",
      }).disabled
    ).toBe(true);
    expect(saveButton().disabled).toBe(true);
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
