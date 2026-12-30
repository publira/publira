import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  mockGetAccessToken,
  mockGetTenantCoinSettingsApi,
  mockListCoinPacksApi,
  mockReorderCoinPacksApi,
  mockUpdateTenantCoinSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCoinSettingsApi: vi.fn(),
  mockListCoinPacksApi: vi.fn(),
  mockReorderCoinPacksApi: vi.fn(),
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
      getTenantCoinSettings: mockGetTenantCoinSettingsApi,
      listCoinPacks: mockListCoinPacksApi,
      reorderCoinPacks: mockReorderCoinPacksApi,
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
