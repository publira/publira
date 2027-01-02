// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderServerTree } from "#lib/render-server-tree";
import type * as SubscriptionsModule from "#lib/subscriptions";

import { MyNotice } from "./my-notice";

const { mockGetMySubscription } = vi.hoisted(() => ({
  mockGetMySubscription: vi.fn(),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT_ID"),
}));

vi.mock("#lib/subscriptions", async () => {
  const actual =
    await vi.importActual<typeof SubscriptionsModule>("#lib/subscriptions");

  return { ...actual, getMySubscription: mockGetMySubscription };
});

const COMPLETE = "Thank you for subscribing. Your plan has started.";

const CONFIRMING =
  "Thank you for subscribing. Your plan appears here once the payment is confirmed.";

const holding = (status: SubscriptionsModule.SubscriptionItem["status"]) => ({
  ok: true,
  subscription: {
    status,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2026-12-01T00:00:00Z",
    plan: { name: "Night pass" },
    store: null,
  },
});

const renderNotice = async (searchParams: Record<string, string>) => {
  const notice = await MyNotice({
    searchParams: Promise.resolve(searchParams),
  });

  await renderServerTree(notice);
};

afterEach(() => {
  document.body.replaceChildren();
});

beforeEach(() => {
  mockGetMySubscription.mockReset();
});

describe("MyNotice", () => {
  it.each(["active", "trialing"] as const)(
    "says the plan has started once the subscription is recorded as %s",
    async (status) => {
      mockGetMySubscription.mockResolvedValue(holding(status));

      await renderNotice({ subscription: "success" });

      expect(screen.getByText(COMPLETE)).toBeTruthy();
      expect(screen.queryByText(CONFIRMING)).toBeNull();
    }
  );

  it.each([
    ["the reader holds no plan", { ok: true, subscription: null }],
    ["only an earlier plan that ended is recorded", holding("canceled")],
    ["the first payment has not gone through", holding("incomplete")],
  ])("says the payment is being confirmed while %s", async (_, result) => {
    mockGetMySubscription.mockResolvedValue(result);

    await renderNotice({ subscription: "success" });

    expect(screen.getByText(CONFIRMING)).toBeTruthy();
    expect(screen.queryByText(COMPLETE)).toBeNull();
  });

  it("says the subscription could not be checked when the plan could not be read", async () => {
    mockGetMySubscription.mockResolvedValue({
      message: "Unavailable.",
      ok: false,
      requiresSignIn: false,
    });

    await renderNotice({ subscription: "success" });

    expect(screen.getByText("Could not check your subscription")).toBeTruthy();
    expect(screen.getByText("Unavailable.")).toBeTruthy();
    expect(screen.queryByText(CONFIRMING)).toBeNull();
    expect(screen.queryByText(COMPLETE)).toBeNull();
  });

  it("words a billing portal that could not be opened without reading the plan", async () => {
    await renderNotice({ billing: "unavailable" });

    expect(
      screen.getByText("Billing cannot be managed on this site at the moment.")
    ).toBeTruthy();
    expect(mockGetMySubscription).not.toHaveBeenCalled();
  });
});
