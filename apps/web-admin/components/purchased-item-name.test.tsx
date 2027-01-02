// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PurchaseItem, PurchasedItem } from "#lib/purchase";

import { PurchasedItemName } from "./purchased-item-name";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(() => {
  cleanup();
});

const purchase = (item: PurchasedItem): PurchaseItem => ({
  item,
  currency: "JPY",
  expiresAt: "",
  id: "018f0e6a-5000-7000-8000-000000000001",
  kind: "purchase",
  listPrice: 500n,
  price: 500n,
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
});

describe("PurchasedItemName", () => {
  it("links an episode's title to its page", () => {
    render(
      <PurchasedItemName
        purchase={purchase({
          kind: "episode",
          publicId: "EPISODE001",
          title: "Episode 1",
        })}
      />
    );

    expect(
      screen.getByRole("link", { name: "Episode 1" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes/EPISODE001");
  });

  it("links a volume with no title by its public ID", () => {
    render(
      <PurchasedItemName
        purchase={purchase({
          kind: "volume",
          publicId: "VOLUME001",
          title: "",
        })}
      />
    );

    expect(screen.getByRole("link", { name: "VOLUME001" })).toBeDefined();
  });

  it("links the rest of a series, counting its episodes, to the series", () => {
    render(
      <PurchasedItemName
        purchase={purchase({
          episodeCount: 12,
          episodes: [],
          kind: "series_bundle",
        })}
      />
    );

    expect(
      screen
        .getByRole("link", { name: "Remaining episodes (12)" })
        .getAttribute("href")
    ).toBe("/series/SERIES001");
  });

  it("writes out a pack of coins with no link", () => {
    render(
      <PurchasedItemName
        purchase={purchase({
          bonusCoins: 100,
          coinName: "Points",
          coins: 1000,
          kind: "coin_pack",
        })}
      />
    );

    expect(
      screen.getByText("1,100 Points (including 100 bonus)")
    ).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
