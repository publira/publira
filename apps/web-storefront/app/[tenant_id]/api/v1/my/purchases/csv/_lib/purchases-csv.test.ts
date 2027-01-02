import { describe, expect, it } from "vitest";

import type { PurchaseItem } from "#lib/purchases";

import { renderPurchasesCsv } from "./purchases-csv";

const HEADER =
  "purchase_id,purchased_at,series_title,episode_number,episode_title,price,refunded_amount,currency,expires_at,refunded_at,status,item,volume_title,coins,bonus_coins,coins_spent\r\n";

const purchase = (overrides: Partial<PurchaseItem> = {}): PurchaseItem => ({
  chargedByStore: false,
  currency: "USD",
  expiresAt: "",
  id: "PURCHASE01",
  isActive: true,
  item: {
    kind: "episode",
    orderIndex: 3,
    publicId: "EPISODE001",
    title: "The Harbor",
  },
  kind: "purchase",
  listPrice: 499,
  priceAtPurchase: 499,
  promotionCode: "",
  purchasedAt: "2026-10-01T09:00:00Z",
  refundRequestedAmount: 0,
  refundedAmount: 0,
  refundedAt: "",
  revokedAt: "",
  series: { publicId: "SERIES001", title: "Night Ferry" },
  ...overrides,
});

describe("renderPurchasesCsv", () => {
  it("starts with a byte order mark and the header row, with CRLF line endings", () => {
    expect(renderPurchasesCsv([])).toBe(`\uFEFF${HEADER}`);
  });

  it("writes a tip as `tip` with the episode it was given on, active until it is refunded or revoked", () => {
    const tip = { isActive: false, kind: "tip", priceAtPurchase: 300 } as const;

    const csv = renderPurchasesCsv([
      purchase(tip),
      purchase({
        ...tip,
        id: "PURCHASE02",
        refundedAmount: 300,
        refundedAt: "2026-10-02T09:00:00Z",
        revokedAt: "2026-10-02T09:00:00Z",
      }),
      purchase({
        ...tip,
        id: "PURCHASE03",
        revokedAt: "2026-10-02T09:00:00Z",
      }),
    ]);

    expect(csv.split("\r\n").slice(1, 4)).toEqual([
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,3.00,0.00,USD,,,active,tip,,,,",
      "PURCHASE02,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,3.00,3.00,USD,,2026-10-02T09:00:00Z,refunded,tip,,,,",
      "PURCHASE03,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,3.00,0.00,USD,,,canceled,tip,,,,",
    ]);
  });

  it("writes amounts in the currency itself, with its own decimal places", () => {
    const csv = renderPurchasesCsv([
      purchase(),
      purchase({ currency: "JPY", id: "PURCHASE02", priceAtPurchase: 500 }),
    ]);

    expect(csv).toBe(
      `\uFEFF${HEADER}` +
        "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,4.99,0.00,USD,,,active,episode,,,,\r\n" +
        "PURCHASE02,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,500,0,JPY,,,active,episode,,,,\r\n"
    );
  });

  it("marks a purchase refunded in full, and leaves a partly refunded one as it is", () => {
    const csv = renderPurchasesCsv([
      purchase({
        isActive: false,
        refundedAmount: 499,
        refundedAt: "2026-10-02T09:00:00Z",
        revokedAt: "2026-10-02T09:00:00Z",
      }),
      purchase({ id: "PURCHASE02", refundedAmount: 200 }),
      purchase({
        expiresAt: "2026-10-01T10:00:00Z",
        id: "PURCHASE03",
        isActive: false,
      }),
    ]);

    expect(csv.split("\r\n").slice(1, 4)).toEqual([
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,4.99,4.99,USD,,2026-10-02T09:00:00Z,refunded,episode,,,,",
      "PURCHASE02,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,4.99,2.00,USD,,,active,episode,,,,",
      "PURCHASE03,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,4.99,0.00,USD,2026-10-01T10:00:00Z,,expired,episode,,,,",
    ]);
  });

  it("marks a purchase revoked with nothing refunded as canceled, not expired", () => {
    const csv = renderPurchasesCsv([
      purchase({
        expiresAt: "2099-01-01T00:00:00Z",
        isActive: false,
        revokedAt: "2026-10-02T09:00:00Z",
      }),
    ]);

    expect(csv.split("\r\n")[1]).toBe(
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,4.99,0.00,USD,2099-01-01T00:00:00Z,,canceled,episode,,,,"
    );
  });

  it("quotes a title with a comma, a quote, or a line break", () => {
    const csv = renderPurchasesCsv([
      purchase({
        item: {
          kind: "episode",
          orderIndex: 1,
          publicId: "EP1",
          title: 'Say "hello"',
        },
        series: { publicId: "S1", title: "Cats, Dogs\nand more" },
      }),
    ]);

    expect(csv).toContain(',"Cats, Dogs\nand more",1,"Say ""hello""",');
  });

  it("writes a title a spreadsheet would run as a formula with a leading apostrophe", () => {
    const csv = renderPurchasesCsv([
      purchase({
        item: {
          kind: "episode",
          orderIndex: 1,
          publicId: "EP1",
          title: "=HYPERLINK(1)",
        },
        series: { publicId: "S1", title: "-5" },
      }),
    ]);

    expect(csv).toContain(",-5,1,'=HYPERLINK(1),");
  });

  it("names a volume in its own column, and leaves the episode columns of a volume and of the rest of a series empty", () => {
    const csv = renderPurchasesCsv([
      purchase({
        item: { kind: "volume", publicId: "VOLUME001", title: "Volume 1" },
        priceAtPurchase: 1200,
      }),
      purchase({
        id: "PURCHASE02",
        item: { episodeCount: 4, episodes: [], kind: "series_bundle" },
        priceAtPurchase: 1800,
      }),
    ]);

    expect(csv.split("\r\n").slice(1, 3)).toEqual([
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,,,12.00,0.00,USD,,,active,volume,Volume 1,,,",
      "PURCHASE02,2026-10-01T09:00:00Z,Night Ferry,,,18.00,0.00,USD,,,active,remaining_episodes,,,,",
    ]);
  });

  it("writes the coins an episode paid with coins took, beside its price of 0", () => {
    const csv = renderPurchasesCsv([
      purchase({
        coinsSpent: { coinName: "Points", count: 300 },
        currency: "JPY",
        priceAtPurchase: 0,
      }),
    ]);

    expect(csv.split("\r\n")[1]).toBe(
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,0,0,JPY,,,active,episode,,,,300"
    );
  });

  it("counts the coins of a pack, its bonus among them, in columns of their own", () => {
    const csv = renderPurchasesCsv([
      purchase({
        item: {
          bonusCoins: 100,
          coinName: "Points",
          coins: 1000,
          kind: "coin_pack",
        },
        priceAtPurchase: 1000,
        series: { publicId: "", title: "" },
      }),
    ]);

    expect(csv.split("\r\n")[1]).toBe(
      "PURCHASE01,2026-10-01T09:00:00Z,,,,10.00,0.00,USD,,,active,coin_pack,,1100,100,"
    );
  });

  it("appends the tax rate and the tax to a file holding a taxed purchase, empty on an untaxed one", () => {
    const csv = renderPurchasesCsv([
      purchase({
        currency: "JPY",
        priceAtPurchase: 1100,
        tax: { amount: 100, rateBps: 1000 },
      }),
      purchase({ currency: "JPY", id: "PURCHASE02", priceAtPurchase: 500 }),
    ]);

    expect(csv.split("\r\n").slice(0, 3)).toEqual([
      `\uFEFF${HEADER.replace("\r\n", "")},tax_rate_percent,tax_amount`,
      "PURCHASE01,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,1100,0,JPY,,,active,episode,,,,,10.00,100",
      "PURCHASE02,2026-10-01T09:00:00Z,Night Ferry,3,The Harbor,500,0,JPY,,,active,episode,,,,,,",
    ]);
  });

  it("keeps the columns it always had for a file holding no taxed purchase", () => {
    expect(renderPurchasesCsv([purchase()]).split("\r\n")[0]).toBe(
      `\uFEFF${HEADER.replace("\r\n", "")}`
    );
  });
});
