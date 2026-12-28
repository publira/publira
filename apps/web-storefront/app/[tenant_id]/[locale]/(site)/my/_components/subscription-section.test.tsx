// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as SubscriptionsModule from "#lib/subscriptions";

import { SubscriptionSection } from "./subscription-section";

const { mockGetMySubscription, mockGetTenantDisplayTimeZone } = vi.hoisted(
  () => ({
    mockGetMySubscription: vi.fn(),
    mockGetTenantDisplayTimeZone: vi.fn(),
  })
);

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/subscriptions", async () => {
  const actual =
    await vi.importActual<typeof SubscriptionsModule>("#lib/subscriptions");

  return {
    ...actual,
    getMySubscription: mockGetMySubscription,
  };
});

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: mockGetTenantDisplayTimeZone,
  getTenantSiteInfo: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLogin: vi.fn(),
}));

vi.mock("../_lib/actions", () => ({
  openBillingPortalAction: vi.fn(),
}));

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The catalog is the real one, so the assertions
// stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => null,
}));

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

beforeEach(() => {
  mockGetMySubscription.mockReset();
  mockGetTenantDisplayTimeZone.mockReset();
  mockGetTenantDisplayTimeZone.mockResolvedValue("UTC");
});

const subscription = (
  overrides: Partial<SubscriptionsModule.SubscriptionItem> = {}
): SubscriptionsModule.SubscriptionItem => ({
  cancelAtPeriodEnd: false,
  currentPeriodEnd: "2026-12-01T00:00:00Z",
  plan: { name: "Night pass" },
  status: "active",
  store: null,
  ...overrides,
});

const renderSection = async () => {
  render(<div>{await SubscriptionSection()}</div>);
};

const manageBilling = () =>
  screen.queryByRole("button", { name: "Manage billing" });

const seePlans = () => screen.queryByRole("link", { name: "See plans" });

describe("SubscriptionSection", () => {
  it("offers Stripe's billing portal for a subscription Stripe bills", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription(),
    });

    await renderSection();

    expect(screen.getByText("Night pass")).toBeTruthy();
    expect(screen.getByText("Renews on Dec 1, 2026.")).toBeTruthy();
    expect(manageBilling()).toBeTruthy();
    expect(screen.queryByText("Billed through the App Store.")).toBeNull();
    expect(
      screen.queryByRole("link", {
        name: "Manage in the App Store",
      })
    ).toBeNull();
    expect(seePlans()).toBeNull();
  });

  it("points an App Store subscription at the App Store", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ store: "app_store" }),
    });

    await renderSection();

    expect(screen.getByText("Billed through the App Store.")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Manage in the App Store" })
        .getAttribute("href")
    ).toBe("https://apps.apple.com/account/subscriptions");
    expect(manageBilling()).toBeNull();
    expect(seePlans()).toBeNull();
  });

  it("tells a reader whose Google Play payment failed to update it there", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "past_due", store: "google_play" }),
    });

    await renderSection();

    expect(
      screen.getByText(
        "Your last payment did not go through. Update your payment method in Google Play to keep reading."
      )
    ).toBeTruthy();
    expect(screen.getByText("Billed through Google Play.")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Manage in Google Play" })
        .getAttribute("href")
    ).toBe("https://play.google.com/store/account/subscriptions");
    expect(
      screen.queryByText(
        "Your last payment did not go through. Update your payment method under Manage billing to keep reading."
      )
    ).toBeNull();
    expect(manageBilling()).toBeNull();
  });

  it("names the App Store when a plan it bills is on hold", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "paused", store: "app_store" }),
    });

    await renderSection();

    expect(
      screen.getByText(
        "Your plan is on hold until a payment goes through. Update your payment method in the App Store."
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Your plan is on hold until a payment goes through. Update your payment method under Manage billing."
      )
    ).toBeNull();
  });

  it("offers the plans again when a store subscription has ended", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "canceled", store: "app_store" }),
    });

    await renderSection();

    expect(screen.getByText("This plan has ended.")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Manage in the App Store" })
    ).toBeTruthy();
    expect(seePlans()).toBeTruthy();
    expect(manageBilling()).toBeNull();
  });
});
