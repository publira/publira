import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN_SESSION_CACHE_TAG,
  ADMIN_SESSION_COOKIE_NAME,
} from "./auth-shared";
import { getAccessToken } from "./session";

const { mockCacheLife, mockCacheTag, mockCookies, mockResolveTenantRouting } =
  vi.hoisted(() => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockCookies: vi.fn(),
    mockResolveTenantRouting: vi.fn(),
  }));

vi.mock("./tenant", () => ({
  SUSPENDED_TENANT: "suspended",
  resolveTenantRouting: mockResolveTenantRouting,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ADMIN_SESSION = {
  purpose: "admin-session",
  tenantId: TENANT_ID,
} as const;

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
  io: () => Promise.resolve(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: () => Promise.resolve(new Headers({ host: "admin.example.com" })),
}));

const cookieStore = (value?: string) => ({
  get: (name: string) =>
    name === ADMIN_SESSION_COOKIE_NAME && value !== undefined
      ? { value }
      : undefined,
});

describe("getAccessToken", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a-test-secret-of-at-least-32-bytes");
    mockCacheLife.mockReset();
    mockCookies.mockReset();
    mockResolveTenantRouting.mockReset();
    mockResolveTenantRouting.mockResolvedValue({
      defaultLocale: "en",
      tenantId: TENANT_ID,
    });
  });

  it("leaves the client cache time of the route to the reads that hold its data", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret(),
      ADMIN_SESSION
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("access-token");
    expect(mockResolveTenantRouting).toHaveBeenCalledWith("admin.example.com");
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: Number.POSITIVE_INFINITY,
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      ADMIN_SESSION_CACHE_TAG
    );
  });

  it.each([
    [
      "the token without the spaces around it",
      "  access-token  ",
      "access-token",
    ],
    ["no token for one of nothing but spaces", "   ", ""],
  ])("answers %s", async (_label, accessToken, expected) => {
    const sealed = await encryptSessionPayload(
      { accessToken, expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret(),
      ADMIN_SESSION
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe(expected);
  });

  it("answers no token without a session cookie", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore());

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session whose expiry has passed", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2000-01-01T00:00:00Z" },
      resolveAuthSecret(),
      ADMIN_SESSION
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session sealed with another secret", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      "another-secret-of-at-least-32-bytes",
      ADMIN_SESSION
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session issued on a tenant other than the host's", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret(),
      {
        purpose: "admin-session",
        tenantId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session the storefront sealed under the same secret", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret(),
      { purpose: "storefront-session", tenantId: TENANT_ID }
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it.each([
    [
      "no tenant",
      () => Promise.resolve({ defaultLocale: null, tenantId: null }),
    ],
    ["a suspended tenant", () => Promise.resolve("suspended")],
    ["a lookup that fails", () => Promise.reject(new Error("unavailable"))],
  ])(
    "answers no token when the host resolves to %s",
    async (_label, resolution) => {
      const sealed = await encryptSessionPayload(
        { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
        resolveAuthSecret(),
        ADMIN_SESSION
      );

      mockResolveTenantRouting.mockImplementationOnce(resolution);
      mockCookies.mockResolvedValueOnce(cookieStore(sealed));

      await expect(getAccessToken()).resolves.toBe("");
    }
  );

  it("answers no token for a value that does not decrypt, whatever its shape", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore("header.payload.signature"));

    await expect(getAccessToken()).resolves.toBe("");
  });
});
