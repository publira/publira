import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockDeleteCookie,
  mockGetAccessToken,
  mockLogoutAdmin,
  mockRedirect,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeleteCookie: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockLogoutAdmin: vi.fn(),
  mockRedirect: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: mockDeleteCookie,
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./admin-auth", () => ({
  logoutAdmin: mockLogoutAdmin,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

describe("logoutAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("tok_abc");
  });

  it("revokes upstream, clears the cookie and redirects to the login screen", async () => {
    const { logoutAction } = await import("./logout-action");

    await logoutAction("TENANT001");

    expect(mockGetAccessToken).toHaveBeenCalledOnce();
    expect(mockLogoutAdmin).toHaveBeenCalledWith("tok_abc", "TENANT001");
    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: "publira_web_admin_auth",
      path: "/",
      secure: false,
    });
    // The step-up token goes with the session it was earned on.
    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: "publira_web_admin_step_up",
      path: "/",
      secure: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith("admin-session-cookie");
    expect(mockRedirect).toHaveBeenCalledWith("/login");
  });

  it("still clears the cookie and redirects when the revoke fails", async () => {
    mockLogoutAdmin.mockRejectedValueOnce(new Error("upstream down"));

    const { logoutAction } = await import("./logout-action");

    await logoutAction("TENANT001");

    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: "publira_web_admin_auth",
      path: "/",
      secure: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith("admin-session-cookie");
    expect(mockRedirect).toHaveBeenCalledWith("/login");
  });

  it("revokes nothing and keeps the cookie for a request from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { logoutAction } = await import("./logout-action");

    await expect(logoutAction("TENANT001")).rejects.toThrow(
      "cross-origin request"
    );

    expect(mockLogoutAdmin).not.toHaveBeenCalled();
    expect(mockDeleteCookie).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
