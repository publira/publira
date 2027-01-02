// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as SubscriptionsModule from "#lib/subscriptions";

import { PlanList } from "./plan-list";

const {
  mockGetMySubscription,
  mockGetTenantSiteInfo,
  mockListSubscriptionPlans,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockGetMySubscription: vi.fn(),
  mockGetTenantSiteInfo: vi.fn(),
  mockListSubscriptionPlans: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/subscriptions", async () => {
  const actual =
    await vi.importActual<typeof SubscriptionsModule>("#lib/subscriptions");

  return {
    ...actual,
    getMySubscription: mockGetMySubscription,
    listSubscriptionPlans: mockListSubscriptionPlans,
  };
});

vi.mock("#lib/tenant", () => ({
  getTenantSiteInfo: mockGetTenantSiteInfo,
}));

vi.mock("../_lib/actions", () => ({
  startSubscriptionCheckoutAction: vi.fn(),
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

vi.mock("#components/series-shelf", () => ({
  Root: () => null,
}));

afterEach(cleanup);

const held = (
  store: SubscriptionsModule.SubscriptionItem["store"],
  status: SubscriptionsModule.SubscriptionItem["status"] = "active"
): SubscriptionsModule.SubscriptionItem => ({
  cancelAtPeriodEnd: false,
  currentPeriodEnd: "2026-12-01T00:00:00Z",
  plan: { name: "Night pass" },
  status,
  store,
});

beforeEach(() => {
  mockGetTenantSiteInfo.mockResolvedValue({
    acceptsPayments: true,
    invoice: { taxRateBps: null },
    paymentProviders: [],
  });
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockGetMySubscription.mockReset();
  mockListSubscriptionPlans.mockReset();
  mockListSubscriptionPlans.mockResolvedValue({
    ok: true,
    value: [
      {
        currency: "JPY",
        description: "",
        id: "plan-id",
        interval: "month",
        intervalCount: 1,
        labels: [],
        name: "Night pass",
        priceAmount: 980,
        scope: "all",
        series: [],
      },
    ],
  });
});

const renderList = async () => {
  render(<div>{await PlanList()}</div>);
};

const subscribe = () => screen.queryByRole("button", { name: "Subscribe" });

const signInToSubscribe = () =>
  screen.queryByRole("link", { name: "Sign in to subscribe" });

const terms = () =>
  [
    "A plan renews automatically, and you are charged every period until you cancel it.",
    "To cancel or to change your payment method, choose Manage billing on My Page.",
    "Episodes you bought apart from a plan are not affected when the plan ends.",
  ].map((copy) => screen.queryByText(copy));

const expectTermsBefore = (control: HTMLElement | null) => {
  for (const term of terms()) {
    expect(control && term?.compareDocumentPosition(control)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  }
};

describe("PlanList", () => {
  it("tells a guest how a plan renews and is canceled before the way to sign in", async () => {
    mockResolveAccessToken.mockResolvedValue(null);

    await renderList();

    expectTermsBefore(signInToSubscribe());
    expect(mockGetMySubscription).not.toHaveBeenCalled();
  });

  it("tells a signed-in reader how a plan renews and is canceled before Subscribe", async () => {
    mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });

    await renderList();

    expectTermsBefore(subscribe());
  });

  it.each([null, "app_store", "google_play"] as const)(
    "leaves the terms of subscribing out for a reader who holds a plan (store: %s)",
    async (store) => {
      mockGetMySubscription.mockResolvedValue({
        ok: true,
        subscription: held(store),
      });

      await renderList();

      expect(terms()).toEqual([null, null, null]);
    }
  );

  it("names the store when the reader already holds its plan", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: held("app_store"),
    });

    await renderList();

    expect(
      screen.getByText(
        "You are subscribed to Night pass through the App Store."
      )
    ).toBeTruthy();
    expect(subscribe()).toBeNull();
  });

  it("keeps the Stripe message when Stripe bills the plan the reader holds", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: held(null),
    });

    await renderList();

    expect(screen.getByText("You are subscribed to Night pass.")).toBeTruthy();
    expect(
      screen.queryByText(
        "You are subscribed to Night pass through the App Store."
      )
    ).toBeNull();
    expect(subscribe()).toBeNull();
  });

  it("still sells a plan after a store subscription has ended", async () => {
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: held("google_play", "canceled"),
    });

    await renderList();

    expect(
      screen.queryByText(
        "You are subscribed to Night pass through Google Play."
      )
    ).toBeNull();
    expect(subscribe()).toBeTruthy();
  });

  it("sells a plan through the provider that takes recurring payments, with no choice of provider", async () => {
    mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });
    mockGetTenantSiteInfo.mockResolvedValue({
      acceptsPayments: true,
      invoice: { taxRateBps: null },
      paymentProviders: [
        { displayName: "PAY.JP", id: "payjp", subscriptions: false },
        { displayName: "Stripe", id: "stripe", subscriptions: true },
      ],
    });

    await renderList();

    expect(subscribe()).toBeTruthy();
    expect(screen.queryByText("Pay with")).toBeNull();
    expect(document.querySelector('input[name="provider"]')).toBeNull();
  });

  it("sells no plan where no provider the tenant holds takes recurring payments", async () => {
    mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });
    mockGetTenantSiteInfo.mockResolvedValue({
      acceptsPayments: true,
      invoice: { taxRateBps: null },
      paymentProviders: [
        { displayName: "PAY.JP", id: "payjp", subscriptions: false },
      ],
    });

    await renderList();

    expect(subscribe()).toBeNull();
    expect(
      screen.getByText("This site cannot take subscriptions at the moment.")
    ).toBeTruthy();
    expect(terms()).toEqual([null, null, null]);
  });

  it("says a plan's price includes tax while the tenant states a rate", async () => {
    mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });

    await renderList();

    expect(screen.queryByText("incl. tax")).toBeNull();

    cleanup();
    mockGetTenantSiteInfo.mockResolvedValue({
      acceptsPayments: true,
      invoice: { taxRateBps: 1000 },
      paymentProviders: [],
    });

    await renderList();

    expect(screen.getByText("incl. tax")).toBeTruthy();
  });

  it("says the plans could not be shown when their read fails", async () => {
    mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });
    mockListSubscriptionPlans.mockResolvedValue({
      message: "The service is unavailable.",
      ok: false,
    });

    await renderList();

    expect(
      screen.getByText("Could not show the subscription plans")
    ).toBeTruthy();
    expect(screen.getByText("The service is unavailable.")).toBeTruthy();
    expect(subscribe()).toBeNull();
  });

  it("still sells the plans when the reader's own subscription could not be read", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "The service is unavailable.",
      ok: false,
      requiresSignIn: false,
    });

    await renderList();

    expect(subscribe()).toBeTruthy();
    expect(signInToSubscribe()).toBeNull();
  });

  it("asks a reader whose session the API rejected to sign in first", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "Please sign in.",
      ok: false,
      requiresSignIn: true,
    });

    await renderList();

    expect(signInToSubscribe()?.getAttribute("href")).toBe(
      "/login?returnTo=%2Fplans"
    );
    expect(subscribe()).toBeNull();
  });
});
