// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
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

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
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

const PURCHASES =
  "You can no longer read what you bought, and none of it is refunded.";

const RECORDS =
  "Your reading history, follows, ratings, and comments are deleted for good. To keep a copy, choose Cancel and request one under Download your data first.";

const consequences = () =>
  screen.getAllByRole("listitem").map((item) => item.textContent);

describe("DeleteAccountConsequences", () => {
  it("tells every reader that purchases stay unreadable and records are deleted", async () => {
    await renderConsequences();

    expect(consequences()).toEqual([PURCHASES, RECORDS]);
  });

  it("says a plan the site bills is canceled with the account", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription(),
    });

    await renderConsequences();

    expect(consequences()).toEqual([
      "Your plan is canceled at once, and the period you have already paid for is not refunded.",
      PURCHASES,
      RECORDS,
    ]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks a reader to cancel an App Store plan there, and links to it", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ store: "app_store" }),
    });

    await renderConsequences();

    expect(consequences()).toEqual([
      "Your plan is billed through the App Store, and deleting your account does not cancel it. Cancel it in the App Store first, or you will go on being billed. Manage in the App Store",
      PURCHASES,
      RECORDS,
    ]);

    const link = screen.getByRole("link", {
      name: "Manage in the App Store",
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

    expect(consequences()).toEqual([
      "Your plan is billed through Google Play, and deleting your account does not cancel it. Cancel it in Google Play first, or you will go on being billed. Manage in Google Play",
      PURCHASES,
      RECORDS,
    ]);
    expect(
      screen
        .getByRole("link", { name: "Manage in Google Play" })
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

    expect(consequences()).toEqual([
      "Your plan, which you have already canceled, ends at once instead of at the end of its period, and the time left is not refunded.",
      PURCHASES,
      RECORDS,
    ]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing about a plan that is over", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ status: "canceled", store: "app_store" }),
    });

    await renderConsequences();

    expect(consequences()).toEqual([PURCHASES, RECORDS]);
  });

  it("warns about store billing when the plan cannot be read", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "Could not load your plan.",
      ok: false,
      requiresSignIn: false,
    });

    await renderConsequences();

    expect(consequences()).toEqual([
      "Deleting your account cancels a plan billed on this site, but not one you subscribed to in the app. Cancel that one in the App Store or Google Play first, or you will go on being billed.",
      PURCHASES,
      RECORDS,
    ]);
  });

  it("counts the coins the reader would lose in the tenant's word for them", async () => {
    mockGetMyCoinBalance.mockResolvedValue(coinBalance(120n));

    await renderConsequences();

    expect(consequences()).toEqual([
      "Your balance of 120 gems is lost.",
      PURCHASES,
      RECORDS,
    ]);
  });

  it("leaves out an empty coin balance", async () => {
    mockGetMyCoinBalance.mockResolvedValue(coinBalance(0n));

    await renderConsequences();

    expect(consequences()).toEqual([PURCHASES, RECORDS]);
  });
});
