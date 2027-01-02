import { Code, ConnectError } from "@publira/api-client/errors";
import {
  EpisodeAccess,
  EpisodeEntitlementSource,
} from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMySeriesPurchaseState } from "./series-purchases";

const { mockGetSeriesEpisodeAccess, mockResolveAccessToken } = vi.hoisted(
  () => ({
    mockGetSeriesEpisodeAccess: vi.fn(),
    mockResolveAccessToken: vi.fn(),
  })
);

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: { getSeriesEpisodeAccess: mockGetSeriesEpisodeAccess },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { Forwarded: "for=198.51.100.7" } }),
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SERIES_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("getMySeriesPurchaseState", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("names the episodes the reader owns and what opens the others to them, and quotes the rest of the series", async () => {
    mockGetSeriesEpisodeAccess.mockResolvedValueOnce({
      episodes: [
        {
          access: EpisodeAccess.ENTITLED,
          entitlementSource: EpisodeEntitlementSource.PURCHASE,
          episodeId: "EPISODE_ID_1",
          episodePublicId: "EPISODE_001",
          owned: true,
        },
        { access: EpisodeAccess.FREE, episodeId: "EPISODE_ID_2", owned: false },
        {
          access: EpisodeAccess.ENTITLED,
          entitlementSource: EpisodeEntitlementSource.SUBSCRIPTION,
          episodeId: "EPISODE_ID_3",
          episodePublicId: "EPISODE_003",
          owned: false,
        },
        {
          access: EpisodeAccess.FREE,
          entitlementSource: EpisodeEntitlementSource.UNSPECIFIED,
          episodeId: "EPISODE_ID_4",
          episodePublicId: "EPISODE_004",
          owned: true,
        },
      ],
      remainder: {
        discountPercent: 10,
        episodeCount: 1,
        listPrice: 300,
        price: 270,
      },
    });

    const result = await getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en");

    expect(mockGetSeriesEpisodeAccess).toHaveBeenCalledWith(
      {
        seriesId: SERIES_ID,
        surface: ClientSurface.WEB,
        tenant: { tenantId: TENANT_ID },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      holds: new Map([
        ["EPISODE_001", { entitlementSource: "purchase", owned: true }],
        ["EPISODE_003", { entitlementSource: "subscription", owned: false }],
        ["EPISODE_004", { entitlementSource: undefined, owned: true }],
      ]),
      ok: true,
      ownedEpisodeIds: new Set(["EPISODE_ID_1", "EPISODE_ID_4"]),
      remainder: {
        discountPercent: 10,
        episodeCount: 1,
        listPrice: 300,
        price: 270,
      },
      signedIn: true,
    });
  });

  it("asks about a guest without a session but with their address, and quotes them the whole series", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    mockGetSeriesEpisodeAccess.mockResolvedValueOnce({
      episodes: [
        {
          access: EpisodeAccess.LOCKED,
          episodeId: "EPISODE_ID_1",
          episodePublicId: "EPISODE_001",
          owned: false,
        },
      ],
      remainder: { episodeCount: 1, listPrice: 300, price: 300 },
    });

    const result = await getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en");

    expect(mockGetSeriesEpisodeAccess.mock.calls[0]?.[1]).toEqual({
      headers: { Forwarded: "for=198.51.100.7" },
    });
    expect(result).toMatchObject({
      ok: true,
      remainder: { discountPercent: 0, episodeCount: 1, price: 300 },
      signedIn: false,
    });
  });

  it("offers nothing when the API quotes no sale", async () => {
    mockGetSeriesEpisodeAccess.mockResolvedValueOnce({ episodes: [] });

    await expect(
      getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en")
    ).resolves.toMatchObject({ ok: true, remainder: null });
  });

  it("offers nothing on a series taken down since the page was read", async () => {
    mockGetSeriesEpisodeAccess.mockRejectedValueOnce(
      new ConnectError("series not found", Code.NotFound)
    );

    await expect(
      getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en")
    ).resolves.toEqual({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(),
      remainder: null,
      signedIn: true,
    });
  });

  it("reports a read that failed in the reader's language", async () => {
    mockGetSeriesEpisodeAccess.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const result = await getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en");

    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toEqual(expect.any(String));
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockGetSeriesEpisodeAccess.mockRejectedValueOnce(
      new ConnectError("bug", Code.Internal)
    );

    await expect(
      getMySeriesPurchaseState(TENANT_ID, SERIES_ID, "en")
    ).rejects.toThrow("bug");
  });
});
