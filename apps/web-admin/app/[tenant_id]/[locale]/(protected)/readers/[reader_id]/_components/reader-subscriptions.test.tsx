// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReaderSubscriptionItem } from "#lib/reader-subscription";

import { ReaderSubscriptions } from "./reader-subscriptions";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

const NOW = Temporal.Instant.from("2026-06-01T00:00:00Z");
const PAST = "2026-05-20T20:00:00Z";
const FUTURE = "2026-06-20T20:00:00Z";

const subscription = (
  overrides: Partial<ReaderSubscriptionItem> = {}
): ReaderSubscriptionItem => ({
  cancelAtPeriodEnd: false,
  currentPeriodEnd: FUTURE,
  endedAt: "",
  id: "018f0e6a-5000-7000-8000-000000000301",
  planId: "plan-1",
  planName: "All-access pass",
  provider: "stripe",
  providerSubscriptionId: "sub_1",
  status: "active",
  store: "",
  test: false,
  ...overrides,
});

const renderSubscriptions = async (
  props: Partial<Parameters<typeof ReaderSubscriptions>[0]> = {}
) =>
  render(
    await ReaderSubscriptions({
      locale: "en",
      now: NOW,
      pageSize: 20,
      planPublicIds: new Map([["plan-1", "PLAN001"]]),
      providerNames: new Map([["stripe", "Stripe"]]),
      subscriptions: [],
      timeZone: "Asia/Seoul",
      ...props,
    })
  );

/** The one row of a list holding `overrides` alone. */
const renderRow = async (overrides: Partial<ReaderSubscriptionItem> = {}) => {
  await renderSubscriptions({ subscriptions: [subscription(overrides)] });

  return within(screen.getByRole("row", { name: /All-access pass/u }));
};

afterEach(() => {
  cleanup();
});

describe("ReaderSubscriptions", () => {
  it("names the plan of a live subscription, where it is billed, and the day its period ends in the tenant's time zone", async () => {
    const row = await renderRow();

    expect(
      row.getByRole("link", { name: "All-access pass" }).getAttribute("href")
    ).toBe("/subscription-plans/PLAN001");
    expect(row.getByText("Active")).toBeTruthy();
    // 2026-06-20T20:00Z is already 21 June in Asia/Seoul.
    expect(row.getByText(/^Paid until Jun 21, 2026/u)).toBeTruthy();
    expect(row.getByText("Renews automatically")).toBeTruthy();
    expect(row.getByText("Stripe")).toBeTruthy();
    expect(row.getByText("sub_1")).toBeTruthy();
    expect(
      row.getByRole("button", {
        name: "Copy the ID of the subscription to All-access pass",
      })
    ).toBeTruthy();
    expect(row.queryByText("Test")).toBeNull();
  });

  it("says a subscription set to cancel does not renew", async () => {
    const row = await renderRow({ cancelAtPeriodEnd: true });

    expect(row.getByText("Active")).toBeTruthy();
    expect(
      row.getByText("Set to cancel at the end of the period")
    ).toBeTruthy();
    expect(row.queryByText("Renews automatically")).toBeNull();
  });

  it("does not call a subscription active once its period has passed", async () => {
    const row = await renderRow({ currentPeriodEnd: PAST });

    expect(row.queryByText("Active")).toBeNull();
    expect(row.getByText("Period over")).toBeTruthy();
    expect(row.getByText(/^Paid until May 21, 2026/u)).toBeTruthy();
    expect(row.getByText("No renewal has been recorded")).toBeTruthy();
  });

  it.each([
    [FUTURE, /^Episodes stay open until Jun 21, 2026/u],
    [PAST, /^Episodes closed on May 21, 2026/u],
  ])(
    "says whether the grace of a past due subscription still runs (%s)",
    async (currentPeriodEnd, text) => {
      const row = await renderRow({ currentPeriodEnd, status: "past_due" });

      expect(row.getByText("Past due")).toBeTruthy();
      expect(row.getByText(text)).toBeTruthy();
    }
  );

  it("gives the day a subscription ended rather than the end of its period", async () => {
    const row = await renderRow({
      cancelAtPeriodEnd: true,
      endedAt: PAST,
      status: "canceled",
    });

    expect(row.getByText("Ended")).toBeTruthy();
    expect(row.getByText(/^Ended on May 21, 2026/u)).toBeTruthy();
    expect(row.queryByText(/Paid until/u)).toBeNull();
    expect(
      row.queryByText("Set to cancel at the end of the period")
    ).toBeNull();
  });

  it("says so when the end of an ended subscription was not recorded", async () => {
    const row = await renderRow({ status: "canceled" });

    expect(row.getByText("When it ended was not recorded")).toBeTruthy();
  });

  it.each(["incomplete", "paused", "unpaid"] as const)(
    "gives no paid period for a subscription nobody paid for (%s)",
    async (status) => {
      const row = await renderRow({ status });

      expect(row.queryByText(/Jun 21, 2026/u)).toBeNull();
    }
  );

  it("names the store that bills a subscription, and marks a test one", async () => {
    const row = await renderRow({
      provider: "",
      providerSubscriptionId: "2000000500000001",
      store: "app_store",
      test: true,
    });

    expect(row.getByText("App Store")).toBeTruthy();
    expect(row.getByText("2000000500000001")).toBeTruthy();
    expect(row.getByText("Test")).toBeTruthy();
  });

  it("names the plan without a link when its screen is not known", async () => {
    await renderSubscriptions({
      planPublicIds: new Map(),
      subscriptions: [subscription()],
    });

    expect(screen.getByText("All-access pass")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "All-access pass" })).toBeNull();
  });

  it("says so when the reader never subscribed", async () => {
    await renderSubscriptions();

    expect(
      screen.getByText("This reader has never subscribed to a plan.")
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders the failure instead of the list", async () => {
    await renderSubscriptions({ listErrorMessage: "Please try again later." });

    expect(
      screen.getByText("Could not display this reader's subscriptions")
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      screen.queryByText("This reader has never subscribed to a plan.")
    ).toBeNull();
  });
});
