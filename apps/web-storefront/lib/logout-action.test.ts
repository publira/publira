import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockClearPublicSessionCookie,
  mockLogoutPublic,
  mockRedirect,
  mockResolveAccessToken,
  mockTenantLocalePath,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPublicSessionCookie: vi.fn(),
  mockLogoutPublic: vi.fn(),
  mockRedirect: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockTenantLocalePath: vi.fn(),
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

vi.mock("./auth-session", () => ({
  clearPublicSessionCookie: mockClearPublicSessionCookie,
}));

vi.mock("./tenant-locale-path", () => ({
  tenantLocalePath: mockTenantLocalePath,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("logoutAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("tok_abc");
    mockTenantLocalePath.mockResolvedValue("/tenant-login-path");
  });

  it("revokes the session, clears its cookie, and redirects to the login page", async () => {
    const { logoutAction } = await import("./logout-action");

    await logoutAction(tenantId, "ja");

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockResolveAccessToken).toHaveBeenCalledOnce();
    expect(mockLogoutPublic).toHaveBeenCalledWith("tok_abc", tenantId);
    expect(mockClearPublicSessionCookie).toHaveBeenCalledOnce();
    expect(mockTenantLocalePath).toHaveBeenCalledWith(tenantId, "ja", "/login");
    expect(mockRedirect).toHaveBeenCalledWith("/tenant-login-path");
  });

  it("clears the cookie and redirects even when the revoke fails", async () => {
    mockLogoutPublic.mockRejectedValueOnce(new Error("upstream down"));

    const { logoutAction } = await import("./logout-action");

    await logoutAction(tenantId, "en");

    expect(mockClearPublicSessionCookie).toHaveBeenCalledOnce();
    expect(mockTenantLocalePath).toHaveBeenCalledWith(tenantId, "en", "/login");
    expect(mockRedirect).toHaveBeenCalledWith("/tenant-login-path");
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
      expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );
});

describe("a request from another origin", () => {
  beforeEach(() => {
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
    expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
