import { decryptSessionPayload } from "@publira/web-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
} from "./auth-shared";
import {
  sealPublicSessionCookie,
  writePublicSessionCookie,
} from "./session-cookie";

const { mockSetCookie, mockUpdateTag } = vi.hoisted(() => ({
  mockSetCookie: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ set: mockSetCookie }),
}));

const SECRET = "test-secret-value-that-is-long-enough-000000";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const session = {
  accessToken: "fresh-token",
  expiresAt: new Date("2026-01-01T00:00:00.000Z"),
};

beforeEach(() => {
  vi.stubEnv("PUBLIRA_AUTH_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("writePublicSessionCookie", () => {
  it("seals the session for its tenant and clears the session read's tag", async () => {
    await writePublicSessionCookie(session, TENANT_ID);

    expect(mockSetCookie).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        expires: session.expiresAt,
        httpOnly: true,
        name: PUBLIC_SESSION_COOKIE_NAME,
        path: "/",
      })
    );
    await expect(
      decryptSessionPayload(mockSetCookie.mock.calls[0]?.[0].value, SECRET, {
        purpose: "storefront-session",
        tenantId: TENANT_ID,
      })
    ).resolves.toEqual({
      accessToken: "fresh-token",
      expiresAt: "2026-01-01T00:00:00.000Z",
      tenantId: TENANT_ID,
    });
    expect(mockUpdateTag).toHaveBeenCalledExactlyOnceWith(
      getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME)
    );
  });
});

describe("sealPublicSessionCookie", () => {
  it("writes the cookie without the tag, which a Route Handler may not clear", async () => {
    await sealPublicSessionCookie(session, TENANT_ID);

    expect(mockSetCookie).toHaveBeenCalledOnce();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
