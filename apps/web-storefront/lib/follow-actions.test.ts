import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockFollowTarget,
  mockRedirect,
  mockUnfollowTarget,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockFollowTarget: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockUnfollowTarget: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("./follow", () => ({
  followTarget: mockFollowTarget,
  followTargetKinds: ["creator", "series"],
  followsCacheTag: (tenantId: string) => `tenant:${tenantId}:follows`,
  unfollowTarget: mockUnfollowTarget,
}));

vi.mock("./auth-session", () => ({
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("./tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("toggleFollowAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("Update only the member's follow cache after a successful follow", async () => {
    mockFollowTarget.mockResolvedValueOnce({ isFollowing: true, ok: true });

    const { toggleFollowAction } = await import("./follow-actions");

    const result = await toggleFollowAction(
      null,
      formData({
        intent: "follow",
        locale: "en",
        returnTo: "/series/SERIES01",
        targetId: "5e000000-0000-4000-8000-000000000001",
        targetKind: "series",
        tenantId,
      })
    );

    expect(result).toEqual({
      isFollowing: true,
      message: "You are now following this.",
      ok: true,
    });
    expect(mockFollowTarget).toHaveBeenCalledWith({
      locale: "en",
      targetId: "5e000000-0000-4000-8000-000000000001",
      targetKind: "series",
      tenantId,
    });
    // The reader's locale is kept when they are sent to sign in again.
    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      "/series/SERIES01",
      expect.any(Function),
      tenantId
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:follows`);
  });

  it("Update only the member's follow cache after successful cancellation", async () => {
    mockUnfollowTarget.mockResolvedValueOnce({ isFollowing: false, ok: true });

    const { toggleFollowAction } = await import("./follow-actions");

    const result = await toggleFollowAction(
      null,
      formData({
        intent: "unfollow",
        locale: "en",
        returnTo: "/creators/CREATOR01",
        targetId: "c0000000-0000-4000-8000-000000000001",
        targetKind: "creator",
        tenantId,
      })
    );

    expect(result).toEqual({
      isFollowing: false,
      message: "You are no longer following this.",
      ok: true,
    });
    expect(mockUnfollowTarget).toHaveBeenCalledWith({
      locale: "en",
      targetId: "c0000000-0000-4000-8000-000000000001",
      targetKind: "creator",
      tenantId,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:follows`);
  });

  it("Update only the member's follow cache using the same Action to remove from the list.", async () => {
    mockUnfollowTarget.mockResolvedValueOnce({ isFollowing: false, ok: true });

    const { toggleFollowAction } = await import("./follow-actions");

    const result = await toggleFollowAction(
      null,
      formData({
        intent: "unfollow",
        locale: "en",
        returnTo: "/settings/follows",
        targetId: "5e000000-0000-4000-8000-000000000001",
        targetKind: "series",
        tenantId,
      })
    );

    expect(result).toEqual({
      isFollowing: false,
      message: "You are no longer following this.",
      ok: true,
    });
    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      "/settings/follows",
      expect.any(Function),
      tenantId
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:follows`);
    expect(mockUpdateTag).toHaveBeenCalledTimes(1);
  });

  it("Invalid target type does not call API", async () => {
    const { toggleFollowAction } = await import("./follow-actions");

    const result = await toggleFollowAction(
      null,
      formData({
        intent: "follow",
        locale: "en",
        returnTo: "/series/SERIES01",
        targetId: "5e000000-0000-4000-8000-000000000001",
        targetKind: "episode",
        tenantId,
      })
    );

    expect(result).toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockFollowTarget).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("If the API rejects, return a message and do not update the tag.", async () => {
    mockFollowTarget.mockResolvedValueOnce({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });

    const { toggleFollowAction } = await import("./follow-actions");

    const result = await toggleFollowAction(
      null,
      formData({
        intent: "follow",
        locale: "en",
        returnTo: "/series/MISSING01",
        targetId: "00000000-0000-4000-8000-00000000dead",
        targetKind: "series",
        tenantId,
      })
    );

    expect(result).toEqual({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it.each(["follow", "unfollow"])(
    "refuses to %s before anything is sent",
    async (intent) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      mockFollowTarget.mockResolvedValue({ isFollowing: true, ok: true });
      mockUnfollowTarget.mockResolvedValue({
        isFollowing: false,
        ok: true,
      });

      const { toggleFollowAction } = await import("./follow-actions");

      await expect(
        toggleFollowAction(
          null,
          formData({
            intent,
            tenantId,
            locale: "en",
            returnTo: "/series/SERIES01",
            targetId: "5e000000-0000-4000-8000-000000000001",
            targetKind: "series",
          })
        )
      ).rejects.toThrow("cross-origin request");
      expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
      expect(mockFollowTarget).not.toHaveBeenCalled();
      expect(mockUnfollowTarget).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

describe("a session the API turns away", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it.each([
    ["follow", mockFollowTarget],
    ["unfollow", mockUnfollowTarget],
  ])(
    "sends the reader who asked to %s to sign in and back to the screen",
    async (intent, write) => {
      write.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);

      const { toggleFollowAction } = await import("./follow-actions");

      await expect(
        toggleFollowAction(
          null,
          formData({
            intent,
            tenantId,
            locale: "en",
            returnTo: "/series/SERIES01",
            targetId: "5e000000-0000-4000-8000-000000000001",
            targetKind: "series",
          })
        )
      ).rejects.toThrow(
        "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSERIES01&reason=session_revoked"
      );
      expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
        "en",
        "/series/SERIES01",
        expect.any(Function),
        tenantId
      );
    }
  );
});
