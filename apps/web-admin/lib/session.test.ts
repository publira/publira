import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ADMIN_SESSION_COOKIE_NAME } from "./admin-auth-shared";
import { getAccessToken } from "./session";

const { mockCacheLife, mockCookies } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCookies: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: vi.fn(),
  io: () => Promise.resolve(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: () => Promise.resolve(new Headers()),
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
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("leaves the client cache time of the route to the reads that hold its data", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret()
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("access-token");
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: Number.POSITIVE_INFINITY,
    });
  });

  it("answers no token without a session cookie", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore());

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session whose expiry has passed", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2000-01-01T00:00:00Z" },
      resolveAuthSecret()
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a session sealed with another secret", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      "another-secret-of-at-least-32-bytes"
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(getAccessToken()).resolves.toBe("");
  });

  it("answers no token for a value that does not decrypt, whatever its shape", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore("header.payload.signature"));

    await expect(getAccessToken()).resolves.toBe("");
  });
});
