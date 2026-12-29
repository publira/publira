import type { SessionAudience } from "@publira/web-session";
import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
} from "./auth-shared";
import { resolveAccessToken } from "./session";

const { mockCacheLife, mockCacheTag, mockCookies, mockResolveTenant } =
  vi.hoisted(() => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockCookies: vi.fn(),
    mockResolveTenant: vi.fn(),
  }));

vi.mock("./tenant-resolution", () => ({
  SUSPENDED_TENANT: "suspended",
  createTenantResolver: () => mockResolveTenant,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const STOREFRONT_SESSION = {
  purpose: "storefront-session",
  tenantId: TENANT_ID,
} as const;

const sealedSession = (audience: SessionAudience = STOREFRONT_SESSION) =>
  encryptSessionPayload(
    { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
    resolveAuthSecret(),
    audience
  );

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
  io: () => Promise.resolve(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: () => Promise.resolve(new Headers({ host: "comics.example.com" })),
}));

const cookieStore = (value?: string) => ({
  get: (name: string) =>
    name === PUBLIC_SESSION_COOKIE_NAME && value !== undefined
      ? { value }
      : undefined,
});

describe("resolveAccessToken", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a-test-secret-of-at-least-32-bytes");
    mockCacheLife.mockReset();
    mockCookies.mockReset();
    mockResolveTenant.mockReset();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: ["en"],
      tenantId: TENANT_ID,
    });
  });

  it("leaves the client cache time of the route to the reads that hold its data", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore(await sealedSession()));

    await expect(resolveAccessToken()).resolves.toBe("access-token");
    expect(mockResolveTenant).toHaveBeenCalledWith("comics.example.com");
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: Number.POSITIVE_INFINITY,
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME)
    );
  });

  it("answers no token without a session cookie", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore());

    await expect(resolveAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session issued on a tenant other than the host's", async () => {
    mockCookies.mockResolvedValueOnce(
      cookieStore(
        await sealedSession({
          purpose: "storefront-session",
          tenantId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        })
      )
    );

    await expect(resolveAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session the console sealed under the same secret", async () => {
    mockCookies.mockResolvedValueOnce(
      cookieStore(
        await sealedSession({ purpose: "admin-session", tenantId: TENANT_ID })
      )
    );

    await expect(resolveAccessToken()).resolves.toBe("");
  });

  it.each([
    ["no tenant", () => Promise.resolve(null)],
    ["a suspended tenant", () => Promise.resolve("suspended")],
    ["a lookup that fails", () => Promise.reject(new Error("unavailable"))],
  ])(
    "answers no token when the host resolves to %s",
    async (_label, resolution) => {
      mockResolveTenant.mockImplementationOnce(resolution);
      mockCookies.mockResolvedValueOnce(cookieStore(await sealedSession()));

      await expect(resolveAccessToken()).resolves.toBe("");
    }
  );

  it("answers no token for a value that does not decrypt, whatever its shape", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore("header.payload.signature"));

    await expect(resolveAccessToken()).resolves.toBe("");
  });
});
