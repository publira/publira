// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PurchasePaidThrough, purchaseStatus } from "./purchase-status";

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
  it("reports a refund in part waiting for the provider as requested", () => {
    expect(
      purchaseStatus(
        { ...standing, refundRequestedAmount: 200n, refundedAmount: 100n },
        NOW
      )
    ).toBe("refunding");
  });

  it("reports a refund in part the provider has recorded as a partial refund", () => {
    expect(purchaseStatus({ ...standing, refundedAmount: 200n }, NOW)).toBe(
      "partly_refunded"
    );
  });

  it.each([
    { expected: "expired", expiresAt: "2026-05-31T23:59:59Z" },
    { expected: "active", expiresAt: "2026-06-01T00:00:01Z" },
    { expected: "active", expiresAt: "not-a-time" },
  ])(
    "reports a purchase that expires at $expiresAt as $expected",
    ({ expected, expiresAt }) => {
      expect(purchaseStatus({ ...standing, expiresAt }, NOW)).toBe(expected);
    }
  );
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
});
