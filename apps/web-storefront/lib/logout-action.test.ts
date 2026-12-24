import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockDeleteCookie,
  mockLogoutPublic,
  mockRedirect,
  mockResolveAccessToken,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeleteCookie: vi.fn(),
  mockLogoutPublic: vi.fn(),
  mockRedirect: vi.fn(),
  mockResolveAccessToken: vi.fn(),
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

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("./auth", () => ({
  logoutPublic: mockLogoutPublic,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./auth-shared", () => ({
  PUBLIC_SESSION_COOKIE_NAME: "publira_web_storefront_auth",
  getPublicSessionCacheTag: (cookieName: string) =>
    `public-session-cookie-${cookieName}`,
}));

vi.mock("./tenant", () => ({
  getTenantDefaultLocale: () => "ja",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("logoutAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("tok_abc");
  });

  it("Revoke upstream to clear cookies and redirect to login", async () => {
    const { logoutAction } = await import("./logout-action");

    await logoutAction(tenantId, "ja");

    expect(mockResolveAccessToken).toHaveBeenCalledOnce();
    expect(mockLogoutPublic).toHaveBeenCalledWith("tok_abc", tenantId);
    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: "publira_web_storefront_auth",
      path: "/",
      secure: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "public-session-cookie-publira_web_storefront_auth"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/login");
  });

  it("Cookie deletion and redirect are performed even if revoke fails", async () => {
    mockLogoutPublic.mockRejectedValueOnce(new Error("upstream down"));

    const { logoutAction } = await import("./logout-action");

    await logoutAction(tenantId, "en");

    expect(mockDeleteCookie).toHaveBeenCalledWith({
      name: "publira_web_storefront_auth",
      path: "/",
      secure: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "public-session-cookie-publira_web_storefront_auth"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/en/login");
  });

  it.each([
    ["a tenant ID that is not one", "TENANT001", "en"],
    ["a locale the site does not serve", tenantId, "xx"],
    ["an address in place of the locale", tenantId, "/evil.example"],
  ])(
    "neither calls the API nor redirects for %s",
    async (_label, boundTenantId, boundLocale) => {
      const { logoutAction } = await import("./logout-action");

      await expect(
        logoutAction(boundTenantId, boundLocale)
      ).resolves.toBeUndefined();
      expect(mockResolveAccessToken).not.toHaveBeenCalled();
      expect(mockLogoutPublic).not.toHaveBeenCalled();
      expect(mockDeleteCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("tok_abc");
  });

  it("refuses to sign out before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { logoutAction } = await import("./logout-action");

    await expect(logoutAction(tenantId, "en")).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
    expect(mockLogoutPublic).not.toHaveBeenCalled();
    expect(mockDeleteCookie).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
