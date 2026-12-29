import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PLATFORM_SESSION_CACHE_TAG,
  PLATFORM_SESSION_COOKIE_NAME,
} from "./auth-shared";
import { resolveAccessToken } from "./session";

const { mockCacheLife, mockCacheTag, mockCookies } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCookies: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
  io: () => Promise.resolve(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: () => Promise.resolve(new Headers()),
}));

const cookieStore = (value?: string) => ({
  get: (name: string) =>
    name === PLATFORM_SESSION_COOKIE_NAME && value !== undefined
      ? { value }
      : undefined,
});

describe("resolveAccessToken", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a-test-secret-of-at-least-32-bytes");
    mockCacheLife.mockReset();
    mockCookies.mockReset();
  });

  it("leaves the client cache time of the route to the reads that hold its data", async () => {
    const sealed = await encryptSessionPayload(
      { accessToken: "access-token", expiresAt: "2999-01-01T00:00:00Z" },
      resolveAuthSecret(),
      { purpose: "platform-session" }
    );

    mockCookies.mockResolvedValueOnce(cookieStore(sealed));

    await expect(resolveAccessToken()).resolves.toBe("access-token");
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({
      stale: Number.POSITIVE_INFINITY,
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      PLATFORM_SESSION_CACHE_TAG
    );
  });

  it("answers no token without a session cookie", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore());

    await expect(resolveAccessToken()).resolves.toBe("");
  });

  it("answers no token for a value that does not decrypt, whatever its shape", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore("header.payload.signature"));

    await expect(resolveAccessToken()).resolves.toBe("");
  });
});
