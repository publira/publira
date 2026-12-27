// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PurchasePaidThrough,
  PurchaseStatusChip,
  purchaseStatus,
} from "./purchase-status";
import type { PurchaseStatus } from "./purchase-status";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const NOW = Temporal.Instant.from("2026-06-01T00:00:00Z");

const standing = {
  expiresAt: "",
  refundRequestedAmount: 0n,
  refundedAmount: 0n,
  refundedAt: "",
  revocationReason: "",
} as const;

describe("purchaseStatus", () => {
  it.each<{
    expected: PurchaseStatus;
    given: string;
    purchase: Partial<Parameters<typeof purchaseStatus>[0]>;
  }>([
    {
      expected: "disputed",
      given: "revoked by a dispute",
      purchase: { revocationReason: "dispute" },
    },
    {
      expected: "disputed",
      given: "disputed after it was refunded",
      purchase: {
        refundedAt: "2026-05-20T00:00:00Z",
        revocationReason: "dispute",
      },
    },
    {
      expected: "refunded",
      given: "with a refund time and no revocation reason",
      purchase: { refundedAt: "2026-05-20T00:00:00Z" },
    },
    {
      expected: "refunded",
      given: "revoked by a refund",
      purchase: { revocationReason: "refund" },
    },
    {
      expected: "refunded",
      given: "revoked by staff once the provider recorded the refund",
      purchase: {
        refundedAt: "2026-05-20T00:00:00Z",
        revocationReason: "staff",
      },
    },
    {
      expected: "refunding",
      given: "revoked by staff",
      purchase: { revocationReason: "staff" },
    },
    {
      expected: "refunding",
      given: "refunded in part with another refund in part waiting",
      purchase: { refundRequestedAmount: 200n, refundedAmount: 100n },
    },
    {
      expected: "partly_refunded",
      given: "refunded in part",
      purchase: { refundedAmount: 200n },
    },
    {
      expected: "partly_refunded",
      given: "refunded in part whose reading period ran out",
      purchase: { expiresAt: "2026-05-31T23:59:59Z", refundedAmount: 200n },
    },
    {
      expected: "expired",
      given: "whose reading period ran out",
      purchase: { expiresAt: "2026-05-31T23:59:59Z" },
    },
    {
      expected: "expired",
      given: "whose reading period ends now",
      purchase: { expiresAt: "2026-06-01T00:00:00Z" },
    },
    {
      expected: "active",
      given: "whose reading period is still running",
      purchase: { expiresAt: "2026-06-01T00:00:01Z" },
    },
    {
      expected: "active",
      given: "whose expiry cannot be read",
      purchase: { expiresAt: "not-a-time" },
    },
    {
      expected: "active",
      given: "with no expiry and no refund",
      purchase: {},
    },
  ])("reports a purchase $given as $expected", ({ expected, purchase }) => {
    expect(purchaseStatus({ ...standing, ...purchase }, NOW)).toBe(expected);
  });
});

describe("PurchaseStatusChip", () => {
  afterEach(cleanup);

  it("marks a test payment beside the purchase's status", async () => {
    render(
      <PurchaseStatusChip now={NOW} purchase={{ ...standing, test: true }} />
    );
    expect(await screen.findByText("Active")).toBeDefined();
    expect(await screen.findByText("Test")).toBeDefined();
  });

  it("shows the status alone for a real payment", async () => {
    render(
      <PurchaseStatusChip now={NOW} purchase={{ ...standing, test: false }} />
    );
    expect(await screen.findByText("Active")).toBeDefined();
    expect(screen.queryByText("Test")).toBeNull();
  });
});

const providerNames = new Map([["stripe", "Stripe"]]);

describe("PurchasePaidThrough", () => {
  afterEach(cleanup);

  it("names the provider a reader paid through", () => {
    render(
      <PurchasePaidThrough
        providerNames={providerNames}
        purchase={{ provider: "stripe", store: "" }}
      />
    );
    expect(screen.getByText("Stripe")).toBeDefined();
  });

  it("says a purchase was paid with coins rather than naming a provider", async () => {
    render(
      <PurchasePaidThrough
        providerNames={providerNames}
        purchase={{ provider: "coins", store: "" }}
      />
    );
    expect(await screen.findByText("Paid with coins")).toBeDefined();
  });

  it("shows the id of a provider that has no registered name", () => {
    render(
      <PurchasePaidThrough
        providerNames={providerNames}
        purchase={{ provider: "unregistered", store: "" }}
      />
    );
    expect(screen.getByText("unregistered")).toBeDefined();
  });

  it.each([
    { expected: "No payment", given: "no store", store: "" },
    { expected: "App Store", given: "app_store", store: "app_store" },
    { expected: "Google Play", given: "google_play", store: "google_play" },
    {
      expected: "other_store",
      given: "an unknown store",
      store: "other_store",
    },
  ])(
    "shows $expected for a purchase with no provider and $given",
    async ({ expected, store }) => {
      render(
        <PurchasePaidThrough
          providerNames={providerNames}
          purchase={{ provider: "", store }}
        />
      );
      expect(await screen.findByText(expected)).toBeDefined();
    }
  );
});
