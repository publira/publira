import { PurchaseRevocationReason } from "@publira/api-client/admin/purchase";
import {
  InAppPurchaseStore,
  PurchaseKind,
} from "@publira/api-client/admin/types";
import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as PurchaseModule from "./purchase";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetPurchase,
  mockListPurchases,
  mockListReaderPurchases,
  mockRefundPurchase,
  mockRefundPurchaseInPart,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetPurchase: vi.fn(),
  mockListPurchases: vi.fn(),
  mockListReaderPurchases: vi.fn(),
  mockRefundPurchase: vi.fn(),
  mockRefundPurchaseInPart: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    purchases: {
      getPurchase: mockGetPurchase,
      listPurchases: mockListPurchases,
      listReaderPurchases: mockListReaderPurchases,
      refundPurchase: mockRefundPurchase,
      refundPurchaseInPart: mockRefundPurchaseInPart,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const PURCHASE_ID = "018f0e6a-5000-7000-8000-000000000001";

const purchase = (
  overrides: Partial<{
    coinName: string;
    coinPack: {
      bonusCoins: number;
      coins: number;
      id: string;
      publicId: string;
    };
    episodeId: string;
    episodePublicId: string;
    episodeTitle: string;
    kind: PurchaseKind;
    listPrice: bigint;
    price: bigint;
    promotionCode: string;
    refundable: boolean;
    refundRequestedAmount: bigint;
    revocationReason: PurchaseRevocationReason;
    revokedAt: string;
    seriesBundle: {
      discountPercent: number;
      episodeCount: number;
      episodes: { publicId: string; title: string }[];
      id: string;
    };
    taxAmount: bigint;
    taxRateBps: number;
    volumeId: string;
    volumePublicId: string;
    volumeTitle: string;
  }> = {}
) => ({
  currency: "JPY",
  episodeId: "018f0e6a-5000-7000-8000-000000000002",
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  expiresAt: "",
  id: PURCHASE_ID,
  inAppPurchaseStore: InAppPurchaseStore.UNSPECIFIED,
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
  revocationReason: PurchaseRevocationReason.UNSPECIFIED,
  revokedAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series 1",
  store: "",
  test: false,
  volumeId: "",
  volumePublicId: "",
  volumeTitle: "",
  ...overrides,
});

beforeEach(() => {
  vi.resetModules();
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("listPurchases", () => {
  it("sends every filter with the cursor, carries the list's tag, and maps the rows", async () => {
    mockListPurchases.mockResolvedValue({
      nextToken: "next-page",
      previousToken: "",
      purchases: [purchase()],
    });

    const { listPurchases } = await import("./purchase");

    const result = await listPurchases("TENANT001", "en", {
      episodeId: "018f0f90-0001-7000-8000-0000000e0001",
      purchasedFrom: "2026-02-28T15:00:00Z",
      purchasedTo: "2026-03-31T15:00:00Z",
      readerEmail: "reader@example.com",
      seriesId: "018f0f90-0001-7000-8000-0000000500a1",
      token: "current-page",
    });

    expect(mockListPurchases).toHaveBeenCalledWith(
      {
        episodeId: "018f0f90-0001-7000-8000-0000000e0001",
        limit: 20,
        purchasedFrom: "2026-02-28T15:00:00Z",
        purchasedTo: "2026-03-31T15:00:00Z",
        readerEmail: "reader@example.com",
        seriesId: "018f0f90-0001-7000-8000-0000000500a1",
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:purchases");
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
    expect(result).toMatchObject({
      nextToken: "next-page",
      ok: true,
      previousToken: "",
      purchases: [
        {
          id: PURCHASE_ID,
          price: 500n,
          refundable: true,
          refundedAmount: 0n,
          revocationReason: "",
        },
      ],
    });
  });

  it("reads the tax a purchase recorded, and none where it recorded no rate", async () => {
    mockListPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      purchases: [purchase({ taxAmount: 45n, taxRateBps: 1000 }), purchase()],
    });

    const { listPurchases } = await import("./purchase");

    const result = await listPurchases("TENANT001", "en");

    expect(result.purchases).toMatchObject([
      { taxAmount: 45n, taxRateBps: 1000 },
      { taxAmount: null, taxRateBps: null },
    ]);
  });

  it("tells an episode, a volume, and the rest of a series apart", async () => {
    mockListPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      purchases: [
        purchase(),
        purchase({
          episodeId: "",
          episodePublicId: "",
          episodeTitle: "",
          volumeId: "018f0e6a-5000-7000-8000-000000000003",
          volumePublicId: "VOLUME001",
          volumeTitle: "Volume 1",
        }),
        purchase({
          episodeId: "",
          episodePublicId: "",
          episodeTitle: "",
          seriesBundle: {
            discountPercent: 10,
            episodeCount: 2,
            episodes: [
              { publicId: "EPISODE002", title: "Episode 2" },
              { publicId: "EPISODE003", title: "Episode 3" },
            ],
            id: "018f0e6a-5000-7000-8000-000000000004",
          },
        }),
        purchase({
          coinName: "Points",
          coinPack: {
            bonusCoins: 100,
            coins: 1000,
            id: "018f0e6a-5000-7000-8000-000000000005",
            publicId: "PACK00000001",
          },
          episodeId: "",
          episodePublicId: "",
          episodeTitle: "",
        }),
      ],
    });

    const { listPurchases } = await import("./purchase");
    const result = await listPurchases("TENANT001", "en");

    expect(result.purchases.map(({ item }) => item)).toEqual([
      { kind: "episode", publicId: "EPISODE001", title: "Episode 1" },
      { kind: "volume", publicId: "VOLUME001", title: "Volume 1" },
      {
        episodeCount: 2,
        episodes: [
          { publicId: "EPISODE002", title: "Episode 2" },
          { publicId: "EPISODE003", title: "Episode 3" },
        ],
        kind: "series_bundle",
      },
      { bonusCoins: 100, coinName: "Points", coins: 1000, kind: "coin_pack" },
    ]);
  });

  it("tells a rental and a tip from a permanent copy", async () => {
    mockListPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      purchases: [
        purchase({ kind: PurchaseKind.PURCHASE }),
        purchase({ kind: PurchaseKind.RENTAL }),
        purchase({ kind: PurchaseKind.TIP }),
        // A server of the release before tips sends no kind.
        purchase(),
      ],
    });

    const { listPurchases } = await import("./purchase");
    const result = await listPurchases("TENANT001", "en");

    expect(result.purchases.map(({ kind }) => kind)).toEqual([
      "purchase",
      "rental",
      "tip",
      "purchase",
    ]);
  });

  it("keeps the price before a promotion code beside what the reader paid", async () => {
    mockListPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      purchases: [
        purchase({ listPrice: 500n, price: 450n, promotionCode: "Welcome10" }),
        // A server of the release before promotion codes sends no list price.
        purchase({ listPrice: 0n }),
      ],
    });

    const { listPurchases } = await import("./purchase");

    const result = await listPurchases("TENANT001", "en");

    expect(result.purchases).toMatchObject([
      { listPrice: 500n, price: 450n, promotionCode: "Welcome10" },
      { listPrice: 500n, price: 500n, promotionCode: "" },
    ]);
  });

  it("reports a failure the API classifies as a message instead of throwing", async () => {
    mockListPurchases.mockRejectedValue(
      new ConnectError("down", Code.Unavailable)
    );

    const { listPurchases } = await import("./purchase");
    const result = await listPurchases("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.purchases).toEqual([]);
    expect(result.message).toBeTruthy();
  });

  it("asks for a sign-in when there is no session, without calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPurchases } = await import("./purchase");
    const result = await listPurchases("TENANT001", "en");

    expect(mockListPurchases).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
  });
});

describe("listReaderPurchases", () => {
  const READER_ID = "018f0e6a-5000-7000-8000-000000000003";

  it("names the reader by their primary key, carries the list's tag, and maps the rows", async () => {
    mockListReaderPurchases.mockResolvedValue({
      nextToken: "",
      previousToken: "previous-page",
      purchases: [purchase()],
    });

    const { listReaderPurchases } = await import("./purchase");

    const result = await listReaderPurchases("TENANT001", "en", READER_ID, {
      token: "current-page",
    });

    expect(mockListReaderPurchases).toHaveBeenCalledWith(
      {
        limit: 20,
        readerId: READER_ID,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:purchases");
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "previous-page",
      purchases: [{ id: PURCHASE_ID, price: 500n }],
    });
  });

  it("reports a failure the API classifies as a message instead of throwing", async () => {
    mockListReaderPurchases.mockRejectedValue(
      new ConnectError("down", Code.Unavailable)
    );

    const { listReaderPurchases } = await import("./purchase");
    const result = await listReaderPurchases("TENANT001", "en", READER_ID);

    expect(result.ok).toBe(false);
    expect(result.purchases).toEqual([]);
    expect(result.message).toBeTruthy();
  });

  it("asks for a sign-in when there is no session, without calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listReaderPurchases } = await import("./purchase");
    const result = await listReaderPurchases("TENANT001", "en", READER_ID);

    expect(mockListReaderPurchases).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
  });
});

describe("getPurchase", () => {
  it("carries the list's tag, so a refund reaches the drawer too", async () => {
    mockGetPurchase.mockResolvedValue({
      purchase: purchase({
        refundable: false,
        revocationReason: PurchaseRevocationReason.STAFF,
        revokedAt: "2026-03-02T00:00:00Z",
      }),
    });

    const { getPurchase } = await import("./purchase");
    const result = await getPurchase("TENANT001", PURCHASE_ID, "en");

    expect(mockGetPurchase).toHaveBeenCalledWith(
      { purchaseId: PURCHASE_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:purchases");
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
    expect(result).toMatchObject({
      ok: true,
      purchase: { refundable: false, revocationReason: "staff" },
    });
  });

  it("answers a purchase the tenant does not hold as none", async () => {
    mockGetPurchase.mockRejectedValue(
      new ConnectError("purchase not found", Code.NotFound)
    );

    const { getPurchase } = await import("./purchase");
    const result = await getPurchase("TENANT001", PURCHASE_ID, "en");

    expect(result).toEqual({ ok: true, purchase: null });
  });
});

describe("refundPurchase", () => {
  it("sends the reason with the purchase and answers the refunded purchase", async () => {
    mockRefundPurchase.mockResolvedValue({
      purchase: purchase({
        refundable: false,
        revocationReason: PurchaseRevocationReason.STAFF,
        revokedAt: "2026-03-02T00:00:00Z",
      }),
    });

    const { refundPurchase } = await import("./purchase");

    const result = await refundPurchase(
      {
        purchaseId: PURCHASE_ID,
        reason: "Bought twice by mistake.",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockRefundPurchase).toHaveBeenCalledWith(
      {
        purchaseId: PURCHASE_ID,
        reason: "Bought twice by mistake.",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      ok: true,
      purchase: { revocationReason: "staff" },
    });
  });

  it("words a refund the API refuses as one that cannot be made here", async () => {
    mockRefundPurchase.mockRejectedValue(
      new ConnectError(
        "a store purchase is refunded through the store",
        Code.FailedPrecondition
      )
    );

    const { refundPurchase } = await import("./purchase");

    const result = await refundPurchase(
      {
        purchaseId: PURCHASE_ID,
        reason: "Asked by the reader.",
        tenantId: "T",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "This purchase cannot be refunded. The payment provider refused the refund, or the purchase can no longer be refunded from the console.",
      ok: false,
    });
  });

  it("lets a rejected session reach the re-authentication flow", async () => {
    mockRefundPurchase.mockRejectedValue(
      new ConnectError("expired", Code.Unauthenticated)
    );

    const { refundPurchase } = await import("./purchase");

    await expect(
      refundPurchase(
        {
          purchaseId: PURCHASE_ID,
          reason: "Asked by the reader.",
          tenantId: "T",
        },
        "en"
      )
    ).rejects.toBeInstanceOf(ConnectError);
  });
});

describe("refundPurchaseInPart", () => {
  const input = {
    amount: 200n,
    purchaseId: PURCHASE_ID,
    reason: "Half of the pages would not load.",
    tenantId: "TENANT001",
  };

  it("sends the amount with the reason and answers the purchase still open", async () => {
    mockRefundPurchaseInPart.mockResolvedValue({
      purchase: purchase({ refundRequestedAmount: 200n }),
    });

    const { refundPurchaseInPart } = await import("./purchase");
    const result = await refundPurchaseInPart(input, "en");

    expect(mockRefundPurchaseInPart).toHaveBeenCalledWith(
      {
        amount: 200n,
        purchaseId: PURCHASE_ID,
        reason: "Half of the pages would not load.",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      purchase: { refundRequestedAmount: 200n, revocationReason: "" },
    });
  });

  it("says a server without the RPC refunded nothing, rather than refunding it all", async () => {
    mockRefundPurchaseInPart.mockRejectedValue(
      new ConnectError("not implemented", Code.Unimplemented)
    );

    const { refundPurchaseInPart } = await import("./purchase");
    const result = await refundPurchaseInPart(input, "en");

    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(result).toEqual({
      message:
        "The API server has not been upgraded to refund part of a purchase yet, so nothing was refunded. Refund all that is left, or try again once the upgrade is finished.",
      ok: false,
    });
  });

  it("says when the amount has come to exceed what is left", async () => {
    mockRefundPurchaseInPart.mockRejectedValue(
      new ConnectError(
        "amount is more than is left to refund",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "amount" }] },
          },
        ]
      )
    );

    const { refundPurchaseInPart } = await import("./purchase");
    const result = await refundPurchaseInPart(input, "en");

    expect(result).toEqual({
      message:
        "The amount is more than is left to refund now. Open the purchase again to see what is left.",
      ok: false,
    });
  });

  it("words a refund the API refuses as one that cannot be made here", async () => {
    mockRefundPurchaseInPart.mockRejectedValue(
      new ConnectError(
        "a refund in part is waiting for the payment provider",
        Code.FailedPrecondition
      )
    );

    const { refundPurchaseInPart } = await import("./purchase");
    const result = await refundPurchaseInPart(input, "en");

    expect(result).toEqual({
      message:
        "This purchase cannot be refunded. The payment provider refused the refund, or the purchase can no longer be refunded from the console.",
      ok: false,
    });
  });
});

describe("a refund that cannot be made", () => {
  const refunds: [
    name: string,
    rpc: Mock,
    refund: (lib: typeof PurchaseModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "refundPurchase",
      mockRefundPurchase,
      (lib) =>
        lib.refundPurchase(
          {
            purchaseId: PURCHASE_ID,
            reason: "Asked by the reader.",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "refundPurchaseInPart",
      mockRefundPurchaseInPart,
      (lib) =>
        lib.refundPurchaseInPart(
          {
            amount: 200n,
            purchaseId: PURCHASE_ID,
            reason: "Asked by the reader.",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
  ];

  it.each(refunds)(
    "%s answers a missing session without calling the API",
    async (_, rpc, refund) => {
      mockGetAccessToken.mockResolvedValue("");

      await expect(refund(await import("./purchase"))).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(refunds)(
    "%s reports the failure when the API answers no purchase",
    async (_, rpc, refund) => {
      rpc.mockResolvedValueOnce({});

      await expect(refund(await import("./purchase"))).resolves.toEqual({
        message: "Could not refund the purchase. Please try again later.",
        ok: false,
      });
    }
  );
});
