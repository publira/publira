import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as CoinsModule from "./coins";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockCreateCoinPackApi,
  mockGetAccessToken,
  mockGetTenantCoinSettingsApi,
  mockListCoinPacksApi,
  mockReorderCoinPacksApi,
  mockRetireCoinPackApi,
  mockUpdateCoinPackApi,
  mockUpdateTenantCoinSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreateCoinPackApi: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCoinSettingsApi: vi.fn(),
  mockListCoinPacksApi: vi.fn(),
  mockReorderCoinPacksApi: vi.fn(),
  mockRetireCoinPackApi: vi.fn(),
  mockUpdateCoinPackApi: vi.fn(),
  mockUpdateTenantCoinSettingsApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    coins: {
      createCoinPack: mockCreateCoinPackApi,
      getTenantCoinSettings: mockGetTenantCoinSettingsApi,
      listCoinPacks: mockListCoinPacksApi,
      reorderCoinPacks: mockReorderCoinPacksApi,
      retireCoinPack: mockRetireCoinPackApi,
      updateCoinPack: mockUpdateCoinPackApi,
      updateTenantCoinSettings: mockUpdateTenantCoinSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const PACK_ONE = "018f0e6a-6000-7000-8000-0000000000d1";
const PACK_TWO = "018f0e6a-6000-7000-8000-0000000000d2";
const PACK_THREE = "018f0e6a-6000-7000-8000-0000000000d3";

const storedSettings = {
  coinUnitAmount: 10,
  contact: "support@example.com",
  enabled: true,
  expiryDays: 180,
  issuerName: "Harbor Press Ltd.",
  names: [
    { locale: "en", name: "Points" },
    { locale: "ja", name: "ポイント" },
  ],
  notice: "Unused Points are not refunded.",
  selling: true,
  termsUrl: "https://example.com/terms",
};

const updateInput = (enabled: boolean) => ({
  coinName: "Points",
  currency: "JPY",
  defaultLocale: "en" as const,
  settings: {
    ...storedSettings,
    enabled,
    names: [{ locale: "en" as const, name: "Points" }],
  },
  tenantId: "TENANT001",
});

const packInput = {
  bonusCoins: 50,
  coins: 500,
  currency: "JPY",
  onSale: true,
  price: 480,
  sortOrder: 2,
};

const storedPack = { ...packInput, id: PACK_ONE, sold: false };

describe("coins", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the settings, the platform's allowance, and the currency under the tenant's tag", async () => {
    mockGetTenantCoinSettingsApi.mockResolvedValueOnce({
      currency: "JPY",
      platformAllowsCoins: true,
      settings: {
        ...storedSettings,
        names: [...storedSettings.names, { locale: "xx", name: "Unknown" }],
      },
    });

    const { getCoinSettings } = await import("./coins");
    const result = await getCoinSettings();

    expect(result).toEqual({
      currency: "JPY",
      ok: true,
      platformAllowsCoins: true,
      settings: storedSettings,
    });
    expect(mockGetTenantCoinSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:coins");
    // The platform's allowance changes in the Platform Console, which clears
    // no tag of this app.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("lists the packs with the service credential, for minutes at most", async () => {
    mockListCoinPacksApi.mockResolvedValueOnce({ packs: [] });

    const { listCoinPacks } = await import("./coins");

    await expect(listCoinPacks()).resolves.toEqual({ ok: true, packs: [] });
    expect(mockListCoinPacksApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:coins");
    // A reader's first purchase marks a pack as sold, which clears no tag.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("confirms the operator of the screen's tenant before getCoinSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getCoinSettings } = await import("./coins");

    await expect(getCoinSettings()).rejects.toBe(redirect);
    expect(mockGetTenantCoinSettingsApi).not.toHaveBeenCalled();
  });

  it("names the readers still holding coins when turning coins off is refused", async () => {
    mockUpdateTenantCoinSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "readers hold coins",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              metadata: { reader_count: "3" },
              reason: "COIN_BALANCES_OUTSTANDING",
            },
          },
        ]
      )
    );

    const { updateCoinSettings } = await import("./coins");
    const result = await updateCoinSettings(updateInput(false), "en");

    expect(result).toEqual({
      fieldErrors: {
        enabled:
          "3 readers still hold Points that have not expired, so coins cannot be turned off. Clear Sell packs and save instead, and turn coins off once those Points have expired.",
      },
      message: expect.any(String),
      ok: false,
    });
  });

  it("reports a name the API refused under the field of its language", async () => {
    mockUpdateTenantCoinSettingsApi.mockRejectedValueOnce(
      new ConnectError("name too long", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "settings.names[0].name" }] },
        },
      ])
    );

    const { updateCoinSettings } = await import("./coins");
    const result = await updateCoinSettings(updateInput(true), "en");

    expect(result).toMatchObject({
      fieldErrors: { "name.en": "Enter a name of 1 to 30 characters." },
      ok: false,
    });
  });

  it("tells a platform that stopped allowing coins from payments that cannot sell a pack", async () => {
    mockUpdateTenantCoinSettingsApi.mockRejectedValue(
      new ConnectError("cannot turn coins on", Code.FailedPrecondition)
    );
    mockGetTenantCoinSettingsApi.mockResolvedValueOnce({
      platformAllowsCoins: false,
    });

    const { updateCoinSettings } = await import("./coins");
    await expect(
      updateCoinSettings(updateInput(true), "en")
    ).resolves.toMatchObject({
      fieldErrors: {
        enabled:
          "The platform does not let tenants issue coins, so they cannot be turned on.",
      },
    });

    mockGetTenantCoinSettingsApi.mockResolvedValueOnce({
      platformAllowsCoins: true,
    });
    await expect(
      updateCoinSettings(updateInput(true), "en")
    ).resolves.toMatchObject({
      fieldErrors: {
        enabled: expect.stringContaining("payment provider or an app store"),
      },
    });
  });

  it("sends the new order and the order the screen showed in one ReorderCoinPacks call", async () => {
    mockReorderCoinPacksApi.mockResolvedValueOnce({ packs: [] });

    const { reorderCoinPacks } = await import("./coins");

    const result = await reorderCoinPacks(
      {
        expectedIds: [PACK_ONE, PACK_TWO, PACK_THREE],
        ids: [PACK_TWO, PACK_ONE, PACK_THREE],
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ ok: true });
    expect(mockReorderCoinPacksApi).toHaveBeenCalledTimes(1);
    expect(mockReorderCoinPacksApi).toHaveBeenCalledWith(
      {
        coinPackIds: [PACK_TWO, PACK_ONE, PACK_THREE],
        expectedCoinPackIds: [PACK_ONE, PACK_TWO, PACK_THREE],
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("asks for a reload when the API refuses an order drawn from a list someone else has changed since", async () => {
    mockReorderCoinPacksApi.mockRejectedValueOnce(
      new ConnectError("coin packs changed", Code.FailedPrecondition)
    );

    const { reorderCoinPacks } = await import("./coins");

    const result = await reorderCoinPacks(
      {
        expectedIds: [PACK_ONE, PACK_TWO],
        ids: [PACK_TWO, PACK_ONE],
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "The packs were changed elsewhere. Reload the page and try again.",
      ok: false,
    });
  });

  it("rethrows an unimplemented answer instead of wording it as a failed reorder", async () => {
    const error = new ConnectError("not implemented", Code.Unimplemented);
    mockReorderCoinPacksApi.mockRejectedValueOnce(error);

    const { reorderCoinPacks } = await import("./coins");

    await expect(
      reorderCoinPacks(
        {
          expectedIds: [PACK_ONE, PACK_TWO],
          ids: [PACK_TWO, PACK_ONE],
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it("names the state the coins are in, and the word for them a reader of a locale sees", async () => {
    const { coinNameFor, coinStatus } = await import("./coins");

    expect(coinStatus({ enabled: false, selling: true })).toBe("off");
    expect(coinStatus({ enabled: true, selling: true })).toBe("selling");
    expect(coinStatus({ enabled: true, selling: false })).toBe("not_selling");

    const names = [{ locale: "en" as const, name: "Points" }];
    expect(coinNameFor(names, "en", "en")).toBe("Points");
    expect(coinNameFor(names, "ja", "en")).toBe("Points");
    expect(coinNameFor([], "ja", "en")).toBeUndefined();
  });
});

const fieldViolation = (field: string) =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

const refusedFor = (reason: string) =>
  new ConnectError("refused", Code.FailedPrecondition, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

describe("a pack save", () => {
  const saves: [
    name: string,
    rpc: Mock,
    save: (lib: typeof CoinsModule) => Promise<{ ok: boolean }>,
    request: object,
  ][] = [
    [
      "createCoinPack",
      mockCreateCoinPackApi,
      (lib) =>
        lib.createCoinPack(
          { coinName: "Points", pack: packInput, tenantId: "TENANT001" },
          "en"
        ),
      { pack: packInput, tenant: { tenantId: "TENANT001" } },
    ],
    [
      "updateCoinPack",
      mockUpdateCoinPackApi,
      (lib) =>
        lib.updateCoinPack(
          {
            coinName: "Points",
            id: PACK_ONE,
            pack: packInput,
            tenantId: "TENANT001",
          },
          "en"
        ),
      {
        coinPackId: PACK_ONE,
        pack: packInput,
        tenant: { tenantId: "TENANT001" },
      },
    ],
  ];

  const refusals: [refusal: string, error: ConnectError, message: string][] = [
    [
      "a currency the tenant no longer sells in",
      fieldViolation("pack.currency"),
      "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
    ],
    [
      "a pack a reader has bought",
      refusedFor("COIN_PACK_SOLD"),
      "This pack has been sold, so its Points, its bonus, and its price can no longer change.",
    ],
    [
      "a pack past the limit",
      refusedFor("COIN_PACK_LIMIT"),
      "A tenant can offer at most 20 packs. Retire one to add another.",
    ],
    [
      "the coins of the pack",
      fieldViolation("pack.coins"),
      "Enter the Points per pack as a whole number of 1 or more.",
    ],
    [
      "the bonus of the pack",
      fieldViolation("pack.bonus_coins"),
      "Enter the bonus Points as a whole number of 0 or more.",
    ],
    [
      "the price of the pack",
      fieldViolation("pack.price"),
      "Enter a price above 0, with no more decimal places than the currency has.",
    ],
    [
      "a field the form does not word",
      fieldViolation("pack.sort_order"),
      "Please check the information you entered.",
    ],
    [
      "a pack that is gone",
      new ConnectError("not found", Code.NotFound),
      "The pack no longer exists. Reload the page.",
    ],
    [
      "a precondition without a reason of its own",
      new ConnectError("refused", Code.FailedPrecondition),
      "Could not save the pack. Please try again later.",
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  describe.each(saves)("%s", (_name, rpc, save, request) => {
    it("sends every field of the pack and answers the stored one", async () => {
      rpc.mockResolvedValueOnce({ pack: storedPack });

      await expect(save(await import("./coins"))).resolves.toEqual({
        ok: true,
        pack: storedPack,
      });
      expect(rpc).toHaveBeenCalledWith(request, {
        headers: { Authorization: "Bearer session-token" },
      });
    });

    it.each(refusals)("words a refusal of %s", async (_, error, message) => {
      rpc.mockRejectedValueOnce(error);

      await expect(save(await import("./coins"))).resolves.toEqual({
        message,
        ok: false,
      });
    });

    it("reports the failure when the API answers no pack", async () => {
      rpc.mockResolvedValueOnce({});

      await expect(save(await import("./coins"))).resolves.toEqual({
        message: "Could not save the pack. Please try again later.",
        ok: false,
      });
    });
  });
});

describe("retireCoinPack", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("names the pack it retires", async () => {
    mockRetireCoinPackApi.mockResolvedValueOnce({});

    const { retireCoinPack } = await import("./coins");

    await expect(
      retireCoinPack({ id: PACK_ONE, tenantId: "TENANT001" }, "en")
    ).resolves.toEqual({ ok: true });
    expect(mockRetireCoinPackApi).toHaveBeenCalledWith(
      { coinPackId: PACK_ONE, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "a pack that is gone",
      Code.NotFound,
      "The pack no longer exists. Reload the page.",
    ],
    [
      "a failed precondition",
      Code.FailedPrecondition,
      "Could not retire the pack. Please try again later.",
    ],
  ])("words a refusal of %s", async (_, code, message) => {
    mockRetireCoinPackApi.mockRejectedValueOnce(
      new ConnectError("refused", code)
    );

    const { retireCoinPack } = await import("./coins");

    await expect(
      retireCoinPack({ id: PACK_ONE, tenantId: "TENANT001" }, "en")
    ).resolves.toEqual({ message, ok: false });
  });
});

describe("every write", () => {
  const writes: [
    name: string,
    rpc: Mock,
    write: (lib: typeof CoinsModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "createCoinPack",
      mockCreateCoinPackApi,
      (lib) =>
        lib.createCoinPack(
          { coinName: "Points", pack: packInput, tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "reorderCoinPacks",
      mockReorderCoinPacksApi,
      (lib) =>
        lib.reorderCoinPacks(
          {
            expectedIds: [PACK_ONE, PACK_TWO],
            ids: [PACK_TWO, PACK_ONE],
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "retireCoinPack",
      mockRetireCoinPackApi,
      (lib) =>
        lib.retireCoinPack({ id: PACK_ONE, tenantId: "TENANT001" }, "en"),
    ],
    [
      "updateCoinPack",
      mockUpdateCoinPackApi,
      (lib) =>
        lib.updateCoinPack(
          {
            coinName: "Points",
            id: PACK_ONE,
            pack: packInput,
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "updateCoinSettings",
      mockUpdateTenantCoinSettingsApi,
      (lib) => lib.updateCoinSettings(updateInput(true), "en"),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(writes)(
    "%s answers a missing session without calling the API",
    async (_, rpc, write) => {
      mockGetAccessToken.mockResolvedValue("");

      await expect(write(await import("./coins"))).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s rethrows a session the API rejects",
    async (_, rpc, write) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./coins"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "%s rethrows an error it cannot classify",
    async (_, rpc, write) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./coins"))).rejects.toBe(error);
    }
  );
});
