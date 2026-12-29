// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { loadPlatformClientMessages } from "#lib/messages";

import { SetupForm } from "./setup-form";

const {
  mockGetPlatformCurrencyForSetup,
  mockGetPlatformHelpLinkPolicyForSetup,
} = vi.hoisted(() => ({
  mockGetPlatformCurrencyForSetup: vi.fn(),
  mockGetPlatformHelpLinkPolicyForSetup: vi.fn(),
}));

vi.mock("#lib/initial-locale", () => ({
  getInitialLocaleCandidate: () => Promise.resolve("en"),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformCurrencyForSetup: mockGetPlatformCurrencyForSetup,
  getPlatformHelpLinkPolicyForSetup: mockGetPlatformHelpLinkPolicyForSetup,
}));

vi.mock("../_lib/actions", () => ({ setupAction: vi.fn() }));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const messages = loadPlatformClientMessages("en");

/** Renders the form once the catalog its Client Components read has loaded. */
const renderSetupForm = async () => {
  const form = await SetupForm();

  return await act(async () => {
    const rendered = render(
      <Suspense fallback={null}>
        <PlatformCatalogProvider locale="en-US" messages={messages}>
          {form}
        </PlatformCatalogProvider>
      </Suspense>
    );

    await messages;

    return rendered;
  });
};

const currencyInput = () =>
  screen.getByRole<HTMLInputElement>("combobox", {
    name: /Default currency/u,
  });

const postedCurrency = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[name="default_currency"]');

const timezoneInput = () =>
  screen.getByRole<HTMLInputElement>("combobox", {
    name: /Default time zone/u,
  });

const postedTimezone = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[name="default_timezone"]');

beforeEach(() => {
  mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "none" });
  mockGetPlatformHelpLinkPolicyForSetup.mockResolvedValue({ state: "none" });
});

const helpLinkMode = (name: string) =>
  screen.getByRole<HTMLElement>("radio", { name });

/** What submitting the form would post under `name`. */
const posted = (container: HTMLElement, name: string) => {
  const form = container.querySelector("form");

  return form ? new FormData(form).getAll(name) : [];
};

afterEach(() => {
  cleanup();
});

describe("SetupForm currency", () => {
  it("starts on the currency publiractl setup saved", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({
      defaultCurrency: "JPY",
      defaultCurrencyLocked: false,
      state: "saved",
    });

    const { container } = await renderSetupForm();

    expect(currencyInput().value).toBe("Japanese Yen (JPY)");
    expect(currencyInput().disabled).toBe(false);
    expect(postedCurrency(container)?.value).toBe("JPY");
    expect(
      screen.getByText(
        "Every tenant sells in this currency until its administrators choose one in Payment settings, and its prices are entered and shown in it. It cannot change once such a tenant has a purchase."
      )
    ).toBeDefined();
  });

  it("shows a locked currency read-only with the reason, and posts none", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({
      defaultCurrency: "JPY",
      defaultCurrencyLocked: true,
      state: "saved",
    });

    const { container } = await renderSetupForm();

    expect(currencyInput().value).toBe("Japanese Yen (JPY)");
    expect(currencyInput().disabled).toBe(true);
    expect(postedCurrency(container)).toBeNull();
    expect(
      screen.getByText(
        "This is the currency saved when the install was set up. A tenant that sells in it already has a purchase, so it cannot change."
      )
    ).toBeDefined();
  });

  it("waits for a choice when the platform has saved no settings", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "none" });

    const { container } = await renderSetupForm();

    expect(currencyInput().value).toBe("");
    expect(currencyInput().disabled).toBe(false);
    expect(postedCurrency(container)?.value).toBe("");
  });

  it("keeps a currency it could not read, and says so beside the field", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "failed" });

    const { container } = await renderSetupForm();

    expect(currencyInput().disabled).toBe(true);
    expect(postedCurrency(container)).toBeNull();
    expect(
      screen.getByText(
        "The saved default currency could not be read, so setup keeps it as it is. Change it in General settings once you have signed in."
      )
    ).toBeDefined();
  });
});

describe("SetupForm time zone", () => {
  beforeEach(() => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "none" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens on the zone the browser runs in", async () => {
    const resolvedOptions = Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...resolvedOptions,
      timeZone: "America/Los_Angeles",
    });

    const { container } = await renderSetupForm();

    expect(timezoneInput().value).toBe("America/Los_Angeles");
    expect(timezoneInput().disabled).toBe(false);
    expect(postedTimezone(container)?.value).toBe("America/Los_Angeles");
    expect(
      screen.getByText(
        "New tenants start on this time zone, and this console shows and counts dates in it. It starts on your browser's time zone."
      )
    ).toBeDefined();
  });
});

describe("SetupForm Help links", () => {
  it("starts on the official documentation when nothing is saved", async () => {
    await renderSetupForm();

    expect(
      helpLinkMode("Official documentation").getAttribute("aria-checked")
    ).toBe("true");
    expect(screen.queryByText("Documentation base address")).toBeNull();
  });

  it("starts on the saved policy, its base included", async () => {
    mockGetPlatformHelpLinkPolicyForSetup.mockResolvedValue({
      helpLinkPolicy: { customBaseUrl: "/help", mode: "custom" },
      state: "saved",
    });

    const { container } = await renderSetupForm();

    expect(helpLinkMode("Custom URL").getAttribute("aria-checked")).toBe(
      "true"
    );
    expect(posted(container, "help_link_mode")).toEqual(["custom"]);
    expect(posted(container, "help_link_custom_base_url")).toEqual(["/help"]);
  });

  it("shows a policy it could not read read-only with the reason, and posts none", async () => {
    mockGetPlatformHelpLinkPolicyForSetup.mockResolvedValue({
      state: "failed",
    });

    const { container } = await renderSetupForm();

    expect(
      helpLinkMode("Official documentation").getAttribute("aria-disabled")
    ).toBe("true");
    expect(posted(container, "help_link_mode")).toEqual([]);
    expect(
      screen.getByText(
        "The saved Help links setting could not be read, so setup keeps it as it is. Change it in General settings once you have signed in."
      )
    ).toBeDefined();
  });
});
