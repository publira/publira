// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: string }) => message,
  useClientMessages: () => (message: string) => message,
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve((message: string) => message),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

const currencyInput = () =>
  screen.getByRole<HTMLInputElement>("combobox", {
    name: /platform\.auth\.setup\.default_currency_label/u,
  });

const postedCurrency = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[name="default_currency"]');

const timezoneInput = () =>
  screen.getByRole<HTMLInputElement>("combobox", {
    name: /platform\.auth\.setup\.default_timezone_label/u,
  });

const postedTimezone = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>('input[name="default_timezone"]');

beforeEach(() => {
  vi.clearAllMocks();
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

    const { container } = render(await SetupForm());

    expect(currencyInput().value).toBe("Japanese Yen (JPY)");
    expect(currencyInput().disabled).toBe(false);
    expect(postedCurrency(container)?.value).toBe("JPY");
    expect(
      screen.getByText("platform.auth.setup.default_currency_help")
    ).toBeDefined();
  });

  it("shows a locked currency read-only with the reason, and posts none", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({
      defaultCurrency: "JPY",
      defaultCurrencyLocked: true,
      state: "saved",
    });

    const { container } = render(await SetupForm());

    expect(currencyInput().value).toBe("Japanese Yen (JPY)");
    expect(currencyInput().disabled).toBe(true);
    expect(postedCurrency(container)).toBeNull();
    expect(
      screen.getByText("platform.auth.setup.default_currency_locked")
    ).toBeDefined();
  });

  it("waits for a choice when the platform has saved no settings", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "none" });

    const { container } = render(await SetupForm());

    expect(currencyInput().value).toBe("");
    expect(currencyInput().disabled).toBe(false);
    expect(postedCurrency(container)?.value).toBe("");
  });

  it("keeps a currency it could not read, and says so beside the field", async () => {
    mockGetPlatformCurrencyForSetup.mockResolvedValue({ state: "failed" });

    const { container } = render(await SetupForm());

    expect(currencyInput().disabled).toBe(true);
    expect(postedCurrency(container)).toBeNull();
    expect(
      screen.getByText("platform.auth.setup.default_currency_load_failed")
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

    const { container } = render(await SetupForm());

    expect(timezoneInput().value).toBe("America/Los_Angeles");
    expect(timezoneInput().disabled).toBe(false);
    expect(postedTimezone(container)?.value).toBe("America/Los_Angeles");
    expect(
      screen.getByText("platform.auth.setup.default_timezone_help")
    ).toBeDefined();
  });
});

describe("SetupForm Help links", () => {
  it("starts on the official documentation when nothing is saved", async () => {
    render(await SetupForm());

    expect(
      helpLinkMode("platform.help_links.official_label").getAttribute(
        "aria-checked"
      )
    ).toBe("true");
    expect(
      screen.queryByText("platform.help_links.custom_base_url_label")
    ).toBeNull();
  });

  it("starts on the saved policy, its base included", async () => {
    mockGetPlatformHelpLinkPolicyForSetup.mockResolvedValue({
      helpLinkPolicy: { customBaseUrl: "/help", mode: "custom" },
      state: "saved",
    });

    const { container } = render(await SetupForm());

    expect(
      helpLinkMode("platform.help_links.custom_label").getAttribute(
        "aria-checked"
      )
    ).toBe("true");
    expect(posted(container, "help_link_mode")).toEqual(["custom"]);
    expect(posted(container, "help_link_custom_base_url")).toEqual(["/help"]);
  });

  it("shows a policy it could not read read-only with the reason, and posts none", async () => {
    mockGetPlatformHelpLinkPolicyForSetup.mockResolvedValue({
      state: "failed",
    });

    const { container } = render(await SetupForm());

    expect(
      helpLinkMode("platform.help_links.official_label").getAttribute(
        "aria-disabled"
      )
    ).toBe("true");
    expect(posted(container, "help_link_mode")).toEqual([]);
    expect(
      screen.getByText("platform.auth.setup.help_links_load_failed")
    ).toBeDefined();
  });
});
