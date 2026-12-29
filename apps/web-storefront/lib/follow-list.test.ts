import { Code, ConnectError } from "@publira/api-client/errors";
import { FollowTargetType } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { followsCacheTag } from "./follow";
import type { FollowListEntry } from "./follow-list";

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

vi.mock("./creators", () => ({
  getPublishedCreatorDetail: mockGetPublishedCreatorDetail,
}));

vi.mock("./catalog", () => ({
  getSeriesDetail: mockGetSeriesDetail,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const seriesFollow = {
  followedAt: "2026-06-02T00:00:00Z",
  targetId: "SERIES01-ID",
  targetPublicId: "SERIES01",
  targetType: FollowTargetType.SERIES,
};

const creatorFollow = {
  followedAt: "2026-06-01T00:00:00Z",
  targetId: "CREATOR01-ID",
  targetPublicId: "CREATOR01",
  targetType: FollowTargetType.CREATOR,
};

describe("listMyFollows", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("Pass the cursor token and limit as is and return the response token", async () => {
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

  it("Get the first page with an empty token and default limit", async () => {
    mockListMyFollows.mockResolvedValue({ follows: [] });

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(mockListMyFollows).toHaveBeenCalledWith(
      {
        limit: 20,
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

  it("Return works and creators with target type in server order", async () => {
    mockListMyFollows.mockResolvedValue({
      follows: [seriesFollow, creatorFollow],
      nextToken: "",
      previousToken: "",
    });

    const { listMyFollows } = await import("./follow-list");
    const result = await listMyFollows(tenantId, { locale: "en" });

    expect(result.ok).toBe(true);
    expect(result.follows).toEqual([
      {
        followedAt: "2026-06-02T00:00:00Z",
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
      },
      {
        followedAt: "2026-06-01T00:00:00Z",
        publicId: "CREATOR01",
        targetId: "CREATOR01-ID",
        targetKind: "creator",
      },
    ]);
  });

  it("Drop target types that this app does not handle", async () => {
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
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
      },
    ]);
  });

  it("Guest does not call RPC and returns it as requiring re-login", async () => {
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

  it("If unauthenticated, it will be returned as requiring re-login.", async () => {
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

  it("Return permission errors in an easy-to-understand manner", async () => {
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

  it("Throw for unexpected failures", async () => {
    mockListMyFollows.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    const { listMyFollows } = await import("./follow-list");
    await expect(listMyFollows(tenantId, { locale: "en" })).rejects.toThrow(
      "Could not load your follows. Please try again later."
    );
  });
});

describe("resolveFollowListItems", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const entries: FollowListEntry[] = [
    {
      followedAt: "2026-06-02T00:00:00Z",
      publicId: "SERIES01",
      targetId: "SERIES01-ID",
      targetKind: "series",
    },
    {
      followedAt: "2026-06-01T00:00:00Z",
      publicId: "CREATOR01",
      targetId: "CREATOR01-ID",
      targetKind: "creator",
    },
  ];

  it("Add the title of the published work/creator and the published page URL", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      ok: true,
      value: { episodes: [], series: { title: "Published Series" } },
    });
    mockGetPublishedCreatorDetail.mockResolvedValueOnce({
      ok: true,
      value: { name: "Published Creator" },
    });

    const { resolveFollowListItems } = await import("./follow-list");
    await expect(
      resolveFollowListItems(tenantId, entries, "en")
    ).resolves.toEqual([
      {
        followedAt: "2026-06-02T00:00:00Z",
        href: "/series/SERIES01",
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
        title: "Published Series",
        unavailable: false,
      },
      {
        followedAt: "2026-06-01T00:00:00Z",
        href: "/creators/CREATOR01",
        publicId: "CREATOR01",
        targetId: "CREATOR01-ID",
        targetKind: "creator",
        title: "Published Creator",
        unavailable: false,
      },
    ]);
    expect(mockGetPublishedCreatorDetail).toHaveBeenCalledWith(
      tenantId,
      "CREATOR01",
      { limit: 1, locale: "en" }
    );
  });

  it("Do not link to a target that has become private, and leave it as closed.", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({ ok: true, value: null });

    const { resolveFollowListItems } = await import("./follow-list");
    const [seriesEntry] = entries;
    await expect(
      resolveFollowListItems(tenantId, [seriesEntry], "en")
    ).resolves.toEqual([
      {
        followedAt: "2026-06-02T00:00:00Z",
        href: undefined,
        publicId: "SERIES01",
        targetId: "SERIES01-ID",
        targetKind: "series",
        title: "Not currently published",
        unavailable: true,
      },
    ]);
  });

  it("If catalog acquisition fails, use publicId as title and leave link.", async () => {
    mockGetPublishedCreatorDetail.mockResolvedValueOnce({
      message: "Could not load the creator.",
      ok: false,
    });

    const { resolveFollowListItems } = await import("./follow-list");
    const [, creatorEntry] = entries;
    await expect(
      resolveFollowListItems(tenantId, [creatorEntry], "en")
    ).resolves.toEqual([
      {
        followedAt: "2026-06-01T00:00:00Z",
        href: "/creators/CREATOR01",
        publicId: "CREATOR01",
        targetId: "CREATOR01-ID",
        targetKind: "creator",
        title: "CREATOR01",
        unavailable: false,
      },
    ]);
  });
});
