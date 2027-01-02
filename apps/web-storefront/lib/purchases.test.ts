import { Code, ConnectError } from "@publira/api-client/errors";
import {
  ClientSurface,
  InAppPurchaseStore,
  PurchaseKind,
} from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  findMyEpisodePurchase,
  listMyPurchases,
  purchasesCacheTag,
} from "./purchases";

const {
  mockCacheLife,
  mockCacheTag,
  mockListMyPurchases,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockListMyPurchases: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    purchase: { listMyPurchases: mockListMyPurchases },
  },
  buildSessionHeaders: (accessToken: string) => ({
    Authorization: `Bearer ${accessToken}`,
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCESS_TOKEN = "session-token";
const DROPPED_ENTRY = { expire: 0, revalidate: 0, stale: 0 };

describe("listMyPurchases", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockCacheTag.mockReset();
    mockResolveAccessToken.mockResolvedValue(ACCESS_TOKEN);
    mockListMyPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      purchases: [],
    });
  });

  it("reads the library the storefront may show", async () => {
    await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(mockListMyPurchases).toHaveBeenCalledWith(
      {
        limit: 20,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId: TENANT_ID },
        token: "",
      },
      { Authorization: `Bearer ${ACCESS_TOKEN}` }
    );
  });

  it("files the library under the reader's purchases tag", async () => {
    await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(mockCacheTag).toHaveBeenCalledWith(purchasesCacheTag(TENANT_ID));
    // A payment provider's notification records a purchase without this
    // storefront, so a browser asks again once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("keeps the currency each purchase was paid in beside its price", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [{ currency: "USD", id: "PURCHASE01", priceAtPurchase: 499 }],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases).toEqual([
      expect.objectContaining({ currency: "USD", priceAtPurchase: 499 }),
    ]);
  });

  it("keeps the price before a promotion code and the code beside what was paid", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          currency: "JPY",
          id: "PURCHASE01",
          listPrice: 300,
          priceAtPurchase: 240,
          promotionCode: "SPRING10",
        },
        // A server that predates promotion codes answers no list price.
        {
          currency: "JPY",
          id: "PURCHASE02",
          listPrice: 0,
          priceAtPurchase: 300,
        },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(
      result.purchases.map(({ listPrice, priceAtPurchase, promotionCode }) => ({
        listPrice,
        priceAtPurchase,
        promotionCode,
      }))
    ).toEqual([
      { listPrice: 300, priceAtPurchase: 240, promotionCode: "SPRING10" },
      { listPrice: 300, priceAtPurchase: 300, promotionCode: "" },
    ]);
  });

  it("says how many coins an episode paid with them took, in the tenant's word for them", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          coinName: "Points",
          coinsSpent: 300,
          currency: "JPY",
          id: "PURCHASE01",
          priceAtPurchase: 0,
        },
        { currency: "JPY", id: "PURCHASE02", priceAtPurchase: 300 },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases.map(({ coinsSpent }) => coinsSpent)).toEqual([
      { coinName: "Points", count: 300 },
      undefined,
    ]);
  });

  it("keeps the tax a purchase was charged, and none where it was charged none", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          currency: "JPY",
          id: "PURCHASE01",
          priceAtPurchase: 1100,
          taxAmount: 100,
          taxRateBps: 1000,
        },
        { currency: "JPY", id: "PURCHASE02", priceAtPurchase: 500 },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases.map(({ tax }) => tax)).toEqual([
      { amount: 100, rateBps: 1000 },
      undefined,
    ]);
  });

  it("says which purchases a store charged", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          currency: "JPY",
          id: "PURCHASE01",
          inAppPurchaseStore: InAppPurchaseStore.GOOGLE_PLAY,
          store: "google_play",
        },
        {
          currency: "JPY",
          id: "PURCHASE02",
          inAppPurchaseStore: InAppPurchaseStore.UNSPECIFIED,
          store: "",
        },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(
      result.purchases.map(({ chargedByStore }) => chargedByStore)
    ).toEqual([true, false]);
  });

  it("reads the store's name from a server that sends no enum", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [{ currency: "JPY", id: "PURCHASE01", store: "app_store" }],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases[0]?.chargedByStore).toBe(true);
  });

  it("says which purchases are rentals and which are tips", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          expiresAt: "2026-10-03T09:00:00Z",
          id: "PURCHASE01",
          kind: PurchaseKind.RENTAL,
        },
        { id: "PURCHASE02", kind: PurchaseKind.PURCHASE },
        { id: "PURCHASE03" },
        { id: "PURCHASE04", kind: PurchaseKind.TIP },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases.map(({ id, kind }) => ({ id, kind }))).toEqual([
      { id: "PURCHASE01", kind: "rental" },
      { id: "PURCHASE02", kind: "purchase" },
      { id: "PURCHASE03", kind: "purchase" },
      { id: "PURCHASE04", kind: "tip" },
    ]);
  });

  it("says what each purchase bought: an episode, a volume, the rest of a series, or a pack", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          episode: { orderIndex: 3, publicId: "EPISODE03", title: "Harbor" },
          id: "PURCHASE01",
        },
        {
          id: "PURCHASE02",
          volume: { orderIndex: 1, publicId: "VOLUME01", title: "Volume 1" },
        },
        {
          id: "PURCHASE03",
          seriesBundle: {
            episodeCount: 3,
            episodes: [
              {
                locale: "ja",
                orderIndex: 4,
                publicId: "EPISODE04",
                title: "Lantern",
              },
              { orderIndex: 5, publicId: "EPISODE05", title: "Tide" },
            ],
          },
        },
        {
          coinName: "Points",
          coinPack: { bonusCoins: 100, coins: 1000, publicId: "PACK01" },
          id: "PURCHASE04",
        },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases.map(({ item }) => item)).toEqual([
      {
        kind: "episode",
        orderIndex: 3,
        publicId: "EPISODE03",
        title: "Harbor",
      },
      { kind: "volume", publicId: "VOLUME01", title: "Volume 1" },
      {
        episodeCount: 3,
        episodes: [
          {
            locale: "ja",
            orderIndex: 4,
            publicId: "EPISODE04",
            title: "Lantern",
          },
          {
            locale: "en",
            orderIndex: 5,
            publicId: "EPISODE05",
            title: "Tide",
          },
        ],
        kind: "series_bundle",
      },
      { bonusCoins: 100, coinName: "Points", coins: 1000, kind: "coin_pack" },
    ]);
  });

  it("keeps the count alone of a purchase of the rest of a series whose episodes the API does not name", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [{ id: "PURCHASE01", seriesBundle: { episodeCount: 4 } }],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases[0]?.item).toEqual({
      episodeCount: 4,
      episodes: [],
      kind: "series_bundle",
    });
  });

  it("keeps what was refunded and what waits to be on each purchase, and when it was refunded and revoked", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      purchases: [
        {
          id: "PURCHASE01",
          refundedAmount: 499,
          refundedAt: "2026-10-02T09:00:00Z",
          revokedAt: "2026-10-02T09:00:00Z",
        },
        {
          id: "PURCHASE02",
          refundRequestedAmount: 499,
          revokedAt: "2026-10-03T09:00:00Z",
        },
        { id: "PURCHASE03" },
      ],
    });

    const result = await listMyPurchases(TENANT_ID, { locale: "en" });

    expect(result.purchases).toEqual([
      expect.objectContaining({
        refundRequestedAmount: 0,
        refundedAmount: 499,
        refundedAt: "2026-10-02T09:00:00Z",
        revokedAt: "2026-10-02T09:00:00Z",
      }),
      expect.objectContaining({
        refundRequestedAmount: 499,
        refundedAmount: 0,
        refundedAt: "",
        revokedAt: "2026-10-03T09:00:00Z",
      }),
      expect.objectContaining({
        refundRequestedAmount: 0,
        refundedAmount: 0,
        refundedAt: "",
        revokedAt: "",
      }),
    ]);
  });

  it("asks a reader with no session to sign in", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(
      listMyPurchases(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockListMyPurchases).not.toHaveBeenCalled();
  });

  it("asks a reader whose session the API rejected to sign in again, and keeps no copy of the refusal", async () => {
    mockListMyPurchases.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    await expect(
      listMyPurchases(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockCacheLife).toHaveBeenLastCalledWith(DROPPED_ENTRY);
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockListMyPurchases.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(listMyPurchases(TENANT_ID, { locale: "en" })).rejects.toThrow(
      "Could not load your purchases. Please try again later."
    );
  });
});

const purchaseOf = (publicId: string, id: string) => ({
  id,
  isActive: true,
  episode: { publicId },
  kind: PurchaseKind.PURCHASE,
});

describe("findMyEpisodePurchase", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue(ACCESS_TOKEN);
  });

  it("finds the newest purchase that opens the episode", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      purchases: [
        purchaseOf("EP_OTHER", "other"),
        purchaseOf("EP_001", "current"),
        purchaseOf("EP_001", "older"),
      ],
    });

    await expect(
      findMyEpisodePurchase(TENANT_ID, "EP_001", "en")
    ).resolves.toMatchObject({ ok: true, purchase: { id: "current" } });
  });

  it("does not take a rental that ran out, a refund, or a tip for the checkout still on its way", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      purchases: [
        {
          ...purchaseOf("EP_001", "expired"),
          expiresAt: "2026-10-03T09:00:00Z",
          isActive: false,
          kind: PurchaseKind.RENTAL,
        },
        {
          ...purchaseOf("EP_001", "refunded"),
          isActive: false,
          refundedAt: "2026-10-02T09:00:00Z",
          revokedAt: "2026-10-02T09:00:00Z",
        },
        {
          ...purchaseOf("EP_001", "tip"),
          isActive: false,
          kind: PurchaseKind.TIP,
        },
      ],
    });

    await expect(
      findMyEpisodePurchase(TENANT_ID, "EP_001", "en")
    ).resolves.toEqual({ ok: true, purchase: null });
  });

  it("does not take a volume with the episode's public ID for the episode", async () => {
    mockListMyPurchases.mockResolvedValueOnce({
      purchases: [
        {
          id: "volume",
          isActive: true,
          kind: PurchaseKind.PURCHASE,
          volume: { publicId: "EP_001" },
        },
      ],
    });

    await expect(
      findMyEpisodePurchase(TENANT_ID, "EP_001", "en")
    ).resolves.toEqual({ ok: true, purchase: null });
  });

  it("reports a guest as a failure, without asking", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    mockListMyPurchases.mockClear();

    await expect(
      findMyEpisodePurchase(TENANT_ID, "EP_001", "en")
    ).resolves.toEqual({
      message: expect.any(String),
      ok: false,
    });
    expect(mockListMyPurchases).not.toHaveBeenCalled();
  });

  it("reports a list that could not be read as a failure", async () => {
    mockListMyPurchases.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(
      findMyEpisodePurchase(TENANT_ID, "EP_001", "en")
    ).resolves.toEqual({
      message: expect.any(String),
      ok: false,
    });
  });

  it("throws an answer it cannot account for, for the notice's boundary", async () => {
    const failure = new ConnectError("internal", Code.Internal);

    mockListMyPurchases.mockRejectedValueOnce(failure);

    await expect(findMyEpisodePurchase(TENANT_ID, "EP_001", "en")).rejects.toBe(
      failure
    );
  });
});
