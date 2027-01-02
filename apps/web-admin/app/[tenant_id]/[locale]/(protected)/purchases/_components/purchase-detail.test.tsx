// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PurchaseItem } from "#lib/purchase";

import { PurchaseDetail } from "./purchase-detail";

const { mockGetPurchase } = vi.hoisted(() => ({ mockGetPurchase: vi.fn() }));

vi.mock("#lib/purchase", () => ({ getPurchase: mockGetPurchase }));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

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

vi.mock("./refund-purchase-button", () => ({
  RefundPurchaseButton: () => null,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a {...props} href={href}>
      {children}
    </a>
  ),
}));

const PURCHASE_ID = "018f0e6a-5000-7000-8000-000000000001";

const purchase = (item: PurchaseItem["item"]): PurchaseItem => ({
  currency: "JPY",
  expiresAt: "",
  id: PURCHASE_ID,
  kind: "purchase",
  listPrice: 900n,
  price: 900n,
  promotionCode: "",
  provider: "stripe",
  purchasedAt: "2026-03-01T12:00:00Z",
  readerEmail: "reader@example.com",
  readerName: "Reader",
  readerPublicId: "READER001",
  refundRequestedAmount: 0n,
  refundable: true,
  refundedAmount: 0n,
  refundedAt: "",
  revocationReason: "",
  revokedAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series 1",
  store: "",
  taxAmount: null,
  taxRateBps: null,
  test: false,
  item,
});

const renderDetail = async (item: PurchaseItem["item"]) => {
  mockGetPurchase.mockResolvedValue({ ok: true, purchase: purchase(item) });

  return render(
    await PurchaseDetail({
      locale: "en",
      now: Temporal.Instant.from("2026-06-01T00:00:00Z"),
      providerNames: new Map([["stripe", "Stripe"]]),
      purchaseId: PURCHASE_ID,
      tenantId: "TENANT001",
      timeZone: "UTC",
    })
  );
};

afterEach(() => {
  cleanup();
});

describe("PurchaseDetail", () => {
  it("lists the episodes a purchase of the rest of a series covered, each linked to its edit screen", async () => {
    await renderDetail({
      episodeCount: 2,
      episodes: [
        { publicId: "EPISODE002", title: "Episode 2" },
        { publicId: "EPISODE003", title: "" },
      ],
      kind: "series_bundle",
    });

    expect(screen.getByText("Remaining episodes (2)")).toBeTruthy();
    expect(screen.getByText("Episodes")).toBeTruthy();

    const links = within(screen.getByRole("list")).getAllByRole("link");

    expect(
      links.map((link) => [link.textContent, link.getAttribute("href")])
    ).toEqual([
      ["Episode 2", "/series/SERIES001/episodes/EPISODE002"],
      ["EPISODE003", "/series/SERIES001/episodes/EPISODE003"],
    ]);
  });

  it("keeps the count alone when the API answers no episodes", async () => {
    await renderDetail({
      episodeCount: 2,
      episodes: [],
      kind: "series_bundle",
    });

    expect(screen.getByText("Remaining episodes (2)")).toBeTruthy();
    expect(screen.queryByText("Episodes")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists no episodes on the purchase of one episode", async () => {
    await renderDetail({
      kind: "episode",
      publicId: "EPISODE001",
      title: "Episode 1",
    });

    expect(
      screen.getByRole("link", { name: "Episode 1" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes/EPISODE001");
    expect(screen.queryByText("Episodes")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });
});
