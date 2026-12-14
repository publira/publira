import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockEncryptSessionPayload, mockSetCookie, mockUpdateTag } = vi.hoisted(
  () => ({
    mockEncryptSessionPayload: vi.fn(),
    mockSetCookie: vi.fn(),
    mockUpdateTag: vi.fn(),
  })
);

vi.mock("@publira/web-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@publira/web-session")>()),
  encryptSessionPayload: mockEncryptSessionPayload,
  resolveAuthSecret: () => "auth-secret",
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ set: mockSetCookie }),
}));

describe("writeAdminSessionCookie", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEncryptSessionPayload.mockResolvedValue("sealed-session");
  });

  it("seals the token, expiry, and tenant it is given", async () => {
    const { writeAdminSessionCookie } = await import("./admin-session-cookie");

    await writeAdminSessionCookie("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", {
      accessToken: "session-token",
      expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
    });

    expect(mockEncryptSessionPayload).toHaveBeenCalledExactlyOnceWith(
      {
        accessToken: "session-token",
        expiresAt: "2026-10-01T00:00:00Z",
      },
      "auth-secret",
      {
        purpose: "admin-session",
        tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }
    );
  });

  it("writes the session cookie to expire with the session and clears the session read's tag", async () => {
    const { writeAdminSessionCookie } = await import("./admin-session-cookie");
    const expiresAt = Temporal.Instant.from("2026-10-01T00:00:00Z");

    await writeAdminSessionCookie("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", {
      accessToken: "session-token",
      expiresAt,
    });

    expect(mockSetCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        httpOnly: true,
        name: "publira_web_admin_auth",
        value: "sealed-session",
      })
    );
    expect(mockSetCookie.mock.calls[0]?.[0].expires.getTime()).toBe(
      expiresAt.epochMilliseconds
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("admin-session-cookie");
  });
});
