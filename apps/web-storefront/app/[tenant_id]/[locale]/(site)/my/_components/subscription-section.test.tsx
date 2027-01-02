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

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

const {
  mockGetMySubscription,
  mockGetTenantDisplayTimeZone,
  mockGetTenantSiteInfo,
  mockListSubscriptionPlans,
  mockRedirectToLogin,
} = vi.hoisted(() => ({
  mockGetMySubscription: vi.fn(),
  mockGetTenantDisplayTimeZone: vi.fn(),
  mockGetTenantSiteInfo: vi.fn(),
  mockListSubscriptionPlans: vi.fn(),
  mockRedirectToLogin: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve(TENANT_ID),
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
    listSubscriptionPlans: mockListSubscriptionPlans,
  };
});

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: mockGetTenantDisplayTimeZone,
  getTenantSiteInfo: mockGetTenantSiteInfo,
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLogin: mockRedirectToLogin,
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
  mockGetTenantSiteInfo.mockReset();
  mockListSubscriptionPlans.mockReset();
  mockRedirectToLogin.mockReset();
  mockRedirectToLogin.mockRejectedValue(new Error("NEXT_REDIRECT"));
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

const cancelInBilling = () =>
  screen.queryByText("To cancel your plan, choose Manage billing.");

const seePlans = () => screen.queryByRole("link", { name: "See plans" });

const billers = [
  ["Stripe", null],
  ["the App Store", "app_store"],
  ["Google Play", "google_play"],
] as const;

type CopyByBiller = Record<(typeof billers)[number][0], string>;

const onEveryBiller = (copy: string): CopyByBiller => ({
  "Google Play": copy,
  Stripe: copy,
  "the App Store": copy,
});

const pastDue: CopyByBiller = {
  "Google Play":
    "Your last payment did not go through. Update your payment method in Google Play to keep reading.",
  Stripe:
    "Your last payment did not go through. Update your payment method under Manage billing to keep reading.",
  "the App Store":
    "Your last payment did not go through. Update your payment method in the App Store to keep reading.",
};

const onHold: CopyByBiller = {
  "Google Play":
    "Your plan is on hold until a payment goes through. Update your payment method in Google Play.",
  Stripe:
    "Your plan is on hold until a payment goes through. Update your payment method under Manage billing.",
  "the App Store":
    "Your plan is on hold until a payment goes through. Update your payment method in the App Store.",
};

const planStates: {
  copy: CopyByBiller;
  /** Whether Stripe goes on with the plan until the reader cancels it. */
  cancelable: boolean;
  /** Whether the plan is over, which offers the plans again. */
  over: boolean;
  status: SubscriptionsModule.SubscriptionItem["status"];
}[] = [
  {
    cancelable: true,
    copy: onEveryBiller("Renews on Dec 1, 2026."),
    over: false,
    status: "active",
  },
  {
    cancelable: true,
    copy: onEveryBiller("Renews on Dec 1, 2026."),
    over: false,
    status: "trialing",
  },
  { cancelable: true, copy: pastDue, over: false, status: "past_due" },
  { cancelable: true, copy: onHold, over: false, status: "paused" },
  { cancelable: true, copy: onHold, over: false, status: "unpaid" },
  {
    cancelable: false,
    copy: onEveryBiller("Your first payment has not gone through yet."),
    over: false,
    status: "incomplete",
  },
  {
    cancelable: false,
    copy: onEveryBiller("This plan has ended."),
    over: true,
    status: "incomplete_expired",
  },
  {
    cancelable: false,
    copy: onEveryBiller("This plan has ended."),
    over: true,
    status: "canceled",
  },
];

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

  describe.each(planStates)(
    "a plan that is $status",
    ({ cancelable, copy, over, status }) => {
      it.each(billers)(
        "says where it stands when %s bills it",
        async (biller, store) => {
          mockGetMySubscription.mockResolvedValue({
            ok: true,
            subscription: subscription({ status, store }),
          });

          await renderSection();

          expect(screen.getByText(copy[biller])).toBeTruthy();
          expect(seePlans() !== null).toBe(over);
          expect(cancelInBilling() !== null).toBe(cancelable && store === null);
        }
      );
    }
  );

  it.each(["active", "trialing"] as const)(
    "says when a plan that is %s ends once the reader has canceled it",
    async (status) => {
      mockGetMySubscription.mockResolvedValue({
        ok: true,
        subscription: subscription({ cancelAtPeriodEnd: true, status }),
      });

      await renderSection();

      expect(
        screen.getByText(
          "Ends on Dec 1, 2026. You can keep reading until then."
        )
      ).toBeTruthy();
      expect(manageBilling()).toBeTruthy();
      expect(cancelInBilling()).toBeNull();
    }
  );

  it("dates the renewal in the tenant's time zone", async () => {
    mockGetTenantDisplayTimeZone.mockResolvedValue("Asia/Tokyo");
    mockGetMySubscription.mockResolvedValue({
      ok: true,
      subscription: subscription({ currentPeriodEnd: "2026-11-30T15:00:00Z" }),
    });

    await renderSection();

    expect(screen.getByText("Renews on Dec 1, 2026.")).toBeTruthy();
  });

  it("sends a reader whose session the API rejected to sign in and back to My Page", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "Please sign in.",
      ok: false,
      requiresSignIn: true,
    });

    await expect(SubscriptionSection()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirectToLogin).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/my",
      TENANT_ID
    );
  });

  it("says the plan could not be shown when its read fails", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "The service is unavailable.",
      ok: false,
      requiresSignIn: false,
    });

    await renderSection();

    expect(screen.getByText("Could not show your plan")).toBeTruthy();
    expect(screen.getByText("The service is unavailable.")).toBeTruthy();
    expect(mockRedirectToLogin).not.toHaveBeenCalled();
  });

  describe("a reader who never subscribed", () => {
    const sellingTenant = { acceptsPayments: true, paymentProviders: [] };
    const plansOnSale = { ok: true, value: [{ id: "plan-id" }] };

    beforeEach(() => {
      mockGetMySubscription.mockResolvedValue({ ok: true, subscription: null });
      mockGetTenantSiteInfo.mockResolvedValue(sellingTenant);
      mockListSubscriptionPlans.mockResolvedValue(plansOnSale);
    });

    it("is offered the plans the site sells", async () => {
      await renderSection();

      expect(
        screen.getByText(
          "You do not have a plan. A plan lets you read every episode it covers without buying each one."
        )
      ).toBeTruthy();
      expect(seePlans()?.getAttribute("href")).toBe("/plans");
      expect(manageBilling()).toBeNull();
    });

    it.each([
      {
        name: "the site has no plan",
        plans: { ok: true, value: [] },
        tenant: sellingTenant,
      },
      {
        name: "the plans could not be read",
        plans: { message: "The service is unavailable.", ok: false },
        tenant: sellingTenant,
      },
      {
        name: "the tenant could not be read",
        plans: plansOnSale,
        tenant: null,
      },
      {
        name: "the site cannot take subscriptions",
        plans: plansOnSale,
        tenant: { acceptsPayments: false, paymentProviders: [] },
      },
    ])("sees no section when $name", async ({ plans, tenant }) => {
      mockGetTenantSiteInfo.mockResolvedValue(tenant);
      mockListSubscriptionPlans.mockResolvedValue(plans);

      await renderSection();

      expect(screen.queryByRole("region")).toBeNull();
    });
  });
});
