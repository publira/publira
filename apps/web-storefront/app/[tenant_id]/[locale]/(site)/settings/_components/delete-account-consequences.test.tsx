// @vitest-environment jsdom

import type { MessageValues } from "@publira/i18n";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as SubscriptionsModule from "#lib/subscriptions";

import { DeleteAccountConsequences } from "./delete-account-consequences";

const { mockGetMyCoinBalance, mockGetMySubscription } = vi.hoisted(() => ({
  mockGetMyCoinBalance: vi.fn(),
  mockGetMySubscription: vi.fn(),
}));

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

vi.mock("#lib/coins", () => ({
  getMyCoinBalance: mockGetMyCoinBalance,
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: string;
    values?: MessageValues;
  }) => (
    <span
      data-values={new URLSearchParams(
        Object.entries(values ?? {}).map(([name, value]) => [
          name,
          String(value),
        ])
      ).toString()}
    >
      {message}
    </span>
  ),
}));

afterEach(cleanup);

beforeEach(() => {
  mockGetMySubscription.mockReset();
  mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });
  mockGetMyCoinBalance.mockReset();
  mockGetMyCoinBalance.mockResolvedValue({ ok: true, value: null });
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

const coinBalance = (coins: bigint) => ({
  ok: true,
  value: {
    coins,
    coinName: "gems",
    nearestExpiryAt: "",
    nearestExpiryCoins: 0n,
    owedCoins: 0n,
  },
});

const renderConsequences = async () => {
  render(<div>{await DeleteAccountConsequences()}</div>);
};

const subscriptionLines = () =>
  screen
    .queryAllByText(/^storefront\.settings\.delete_consequence_subscription/u)
    .map((node) => node.textContent);

describe("DeleteAccountConsequences", () => {
  it("tells every reader that purchases stay unreadable and records are deleted", async () => {
    await renderConsequences();

    expect(
      screen.getByText("storefront.settings.delete_consequence_purchases")
    ).toBeTruthy();
    expect(
      screen.getByText("storefront.settings.delete_consequence_records")
    ).toBeTruthy();
    expect(subscriptionLines()).toEqual([]);
    expect(
      screen.queryByText("storefront.settings.delete_consequence_coins")
    ).toBeNull();
  });

  it("says a plan the site bills is canceled with the account", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription(),
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([
      "storefront.settings.delete_consequence_subscription",
    ]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks a reader to cancel an App Store plan there, and links to it", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ store: "app_store" }),
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([
      "storefront.settings.delete_consequence_subscription_app_store",
    ]);

    const link = screen.getByRole("link", {
      name: "storefront.my.manage_in_app_store",
    });

    expect(link.getAttribute("href")).toBe(
      "https://apps.apple.com/account/subscriptions"
    );
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("asks a reader whose Google Play plan is on hold to cancel it there", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "paused", store: "google_play" }),
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([
      "storefront.settings.delete_consequence_subscription_google_play",
    ]);
    expect(
      screen
        .getByRole("link", { name: "storefront.my.manage_in_google_play" })
        .getAttribute("href")
    ).toBe("https://play.google.com/store/account/subscriptions");
  });

  it("does not ask for a store cancellation the reader has already made", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({
        cancelAtPeriodEnd: true,
        store: "app_store",
      }),
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([
      "storefront.settings.delete_consequence_subscription_canceled",
    ]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing about a plan that is over", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "canceled", store: "app_store" }),
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([]);
  });

  it("warns about store billing when the plan cannot be read", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "Could not load your plan.",
      ok: false,
      requiresSignIn: false,
    });

    await renderConsequences();

    expect(subscriptionLines()).toEqual([
      "storefront.settings.delete_consequence_subscription_unknown",
    ]);
  });

  it("counts the coins the reader would lose in the tenant's word for them", async () => {
    mockGetMyCoinBalance.mockResolvedValue(coinBalance(120n));

    await renderConsequences();

    expect(
      screen.getByText("storefront.settings.delete_consequence_coins").dataset
        .values
    ).toBe("coin_name=gems&count=120");
  });

  it("leaves out an empty coin balance", async () => {
    mockGetMyCoinBalance.mockResolvedValue(coinBalance(0n));

    await renderConsequences();

    expect(
      screen.queryByText("storefront.settings.delete_consequence_coins")
    ).toBeNull();
  });
});
