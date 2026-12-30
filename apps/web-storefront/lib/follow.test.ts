import { Code, ConnectError } from "@publira/api-client/errors";
import { FollowTargetType } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  followsCacheTag,
  followTarget,
  getMyFollowStatus,
  toFollowTargetKind,
  toFollowTargetType,
  unfollowTarget,
} from "./follow";

const {
  mockCacheLife,
  mockCacheTag,
  mockFollow,
  mockGetMyFollowStatus,
  mockResolveAccessToken,
  mockUnfollow,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockFollow: vi.fn(),
  mockGetMyFollowStatus: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUnfollow: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    follow: {
      follow: mockFollow,
      getMyFollowStatus: mockGetMyFollowStatus,
      unfollow: mockUnfollow,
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

describe("toFollowTargetType", () => {
  it("maps creator and series kinds onto the Follow API enum", () => {
    expect(toFollowTargetType("creator")).toBe(FollowTargetType.CREATOR);
    expect(toFollowTargetType("series")).toBe(FollowTargetType.SERIES);
  });
});

describe("toFollowTargetKind", () => {
  it("maps creator and series enums back onto the app kinds", () => {
    expect(toFollowTargetKind(FollowTargetType.CREATOR)).toBe("creator");
    expect(toFollowTargetKind(FollowTargetType.SERIES)).toBe("series");
  });

  it("drops episode and unspecified — this app has no public page for those", () => {
    expect(toFollowTargetKind(FollowTargetType.EPISODE)).toBeNull();
    expect(toFollowTargetKind(FollowTargetType.UNSPECIFIED)).toBeNull();
  });
});

describe("getMyFollowStatus", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("answers a guest as signed out without calling the API", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    const result = await getMyFollowStatus(
      tenantId,
      "series",
      "SERIES01",
      "en"
    );

    expect(result).toEqual({
      isFollowing: false,
      ok: true,
      signedIn: false,
    });
    expect(mockGetMyFollowStatus).not.toHaveBeenCalled();
  });

  it("answers whether the reader follows the target", async () => {
    mockGetMyFollowStatus.mockResolvedValueOnce({ isFollowing: true });

    const result = await getMyFollowStatus(
      tenantId,
      "creator",
      "CREATOR01",
      "en"
    );

    expect(mockGetMyFollowStatus).toHaveBeenCalledWith(
      {
        surface: ClientSurface.WEB,
        target: { id: "CREATOR01", type: FollowTargetType.CREATOR },
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      isFollowing: true,
      ok: true,
      signedIn: true,
    });
    // The mobile app follows without this storefront, so a browser asks again
    // once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      followsCacheTag(tenantId)
    );
  });

  it("answers a rejected session as signed out", async () => {
    mockGetMyFollowStatus.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    const result = await getMyFollowStatus(
      tenantId,
      "series",
      "SERIES01",
      "en"
    );

    expect(result).toEqual({
      isFollowing: false,
      ok: true,
      signedIn: false,
    });
  });

  it("says a target that is missing or not published could not be found", async () => {
    mockGetMyFollowStatus.mockRejectedValueOnce(
      new ConnectError("missing", Code.NotFound)
    );

    const result = await getMyFollowStatus(
      tenantId,
      "series",
      "MISSING01",
      "en"
    );

    expect(result).toEqual({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });
  });
});

describe("followTarget / unfollowTarget", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("follows a series and answers that it is followed", async () => {
    mockFollow.mockResolvedValueOnce({ isFollowing: true });

    await expect(
      followTarget({
        locale: "en",
        targetId: "SERIES01",
        targetKind: "series",
        tenantId,
      })
    ).resolves.toEqual({ isFollowing: true, ok: true });
    expect(mockFollow).toHaveBeenCalledWith(
      {
        surface: ClientSurface.WEB,
        target: { id: "SERIES01", type: FollowTargetType.SERIES },
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("unfollows an author and answers that they are no longer followed", async () => {
    mockUnfollow.mockResolvedValueOnce({ isFollowing: false });

    await expect(
      unfollowTarget({
        locale: "en",
        targetId: "CREATOR01",
        targetKind: "creator",
        tenantId,
      })
    ).resolves.toEqual({ isFollowing: false, ok: true });
    expect(mockUnfollow).toHaveBeenCalledWith(
      expect.objectContaining({ surface: ClientSurface.WEB }),
      expect.anything()
    );
  });

  it("rethrows a rejected session so the caller can ask the reader to sign in again", async () => {
    mockFollow.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    await expect(
      followTarget({
        locale: "en",
        targetId: "SERIES01",
        targetKind: "series",
        tenantId,
      })
    ).rejects.toBeInstanceOf(ConnectError);
  });
});
