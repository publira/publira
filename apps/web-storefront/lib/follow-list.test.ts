import { Code, ConnectError } from "@publira/api-client/errors";
import { FollowTargetType } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { followsCacheTag } from "./follow";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetPublishedCreatorDetail,
  mockGetSeriesDetail,
  mockListMyFollows,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetPublishedCreatorDetail: vi.fn(),
  mockGetSeriesDetail: vi.fn(),
  mockListMyFollows: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: {
      getPublishedCreatorDetail: mockGetPublishedCreatorDetail,
      getSeriesDetail: mockGetSeriesDetail,
    },
    follow: {
      listMyFollows: mockListMyFollows,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const seriesFollow = {
  followedAt: "2026-06-02T00:00:00Z",
  targetId: "SERIES01-ID",
  targetName: "Published Series",
  targetNameLocale: "en",
  targetPublicId: "SERIES01",
  targetType: FollowTargetType.SERIES,
};

const creatorFollow = {
  followedAt: "2026-06-01T00:00:00Z",
  targetId: "CREATOR01-ID",
  targetName: "Published Creator",
  targetNameLocale: "",
  targetPublicId: "CREATOR01",
  targetType: FollowTargetType.CREATOR,
};

describe("listMyFollows", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("sends the token and the limit as they are, and answers the tokens of the response", async () => {
    mockListMyFollows.mockResolvedValue({
      follows: [],
      nextToken: "next-page",
      previousToken: "previous-page",
    });

    const { listMyFollows } = await import("./follow-list");

    const result = await listMyFollows(tenantId, {
      limit: 20,
      locale: "en",
      token: "current-page",
    });

    expect(mockListMyFollows).toHaveBeenCalledWith(
      {
        limit: 20,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      follows: [],
      nextToken: "next-page",
      ok: true,
      previousToken: "previous-page",
    });
    // The mobile app follows without this storefront, so a browser asks again
    // once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      followsCacheTag(tenantId)
    );
  });

  it("asks for the first page of 20 when neither a token nor a limit is given", async () => {
    mockListMyFollows.mockResolvedValue({ follows: [] });

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(mockListMyFollows).toHaveBeenCalledWith(
      {
        limit: 20,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      follows: [],
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("names and links a page of series and authors from ListMyFollows alone", async () => {
    mockListMyFollows.mockResolvedValue({
      follows: [seriesFollow, creatorFollow],
      nextToken: "",
      previousToken: "",
    });

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result.ok).toBe(true);
    expect(mockListMyFollows).toHaveBeenCalledOnce();
    expect(mockGetSeriesDetail).not.toHaveBeenCalled();
    expect(mockGetPublishedCreatorDetail).not.toHaveBeenCalled();
    expect(result.follows).toEqual([
      {
        followedAt: "2026-06-02T00:00:00Z",
        href: "/series/SERIES01",
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
        title: "Published Series",
        titleLocale: "en",
      },
      {
        followedAt: "2026-06-01T00:00:00Z",
        href: "/creators/CREATOR01",
        publicId: "CREATOR01",
        targetId: "CREATOR01-ID",
        targetKind: "creator",
        title: "Published Creator",
        titleLocale: undefined,
      },
    ]);
  });

  it("drops a kind of target this app has no page for", async () => {
    mockListMyFollows.mockResolvedValue({
      follows: [
        {
          followedAt: "2026-06-03T00:00:00Z",
          targetPublicId: "EPISODE01",
          targetType: FollowTargetType.EPISODE,
        },
        seriesFollow,
      ],
    });

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result.follows).toEqual([
      {
        followedAt: "2026-06-02T00:00:00Z",
        href: "/series/SERIES01",
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
        title: "Published Series",
        titleLocale: "en",
      },
    ]);
  });

  it("asks a guest to sign in without calling the API", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result).toEqual({
      follows: [],
      message: "Your session is no longer valid. Please sign in again.",
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    });
    expect(mockListMyFollows).not.toHaveBeenCalled();
  });

  it("asks a reader whose session was rejected to sign in", async () => {
    mockListMyFollows.mockRejectedValue(
      new ConnectError("unauthenticated", Code.Unauthenticated)
    );

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result).toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
  });

  it("words a refused permission for the reader", async () => {
    mockListMyFollows.mockRejectedValue(
      new ConnectError("permission denied", Code.PermissionDenied)
    );

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result).toEqual({
      follows: [],
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: false,
    });
  });

  it("throws an error it cannot classify", async () => {
    mockListMyFollows.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    const { listMyFollows } = await import("./follow-list");
    await expect(listMyFollows(tenantId, { locale: "en" })).rejects.toThrow(
      "Could not load your follows. Please try again later."
    );
  });
});
