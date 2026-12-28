import type { SessionAudience } from "@publira/web-session";
import { encryptSessionPayload } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  hasActiveAdminSessionCookie,
} from "./auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ADMIN_SESSION: SessionAudience = {
  purpose: "admin-session",
  tenantId: TENANT_ID,
};

const sealedCookie = (
  expiresAt: string,
  audience: SessionAudience = ADMIN_SESSION
): Promise<string> =>
  encryptSessionPayload(
    { expiresAt, accessToken: "header.payload.signature" },
    PUBLIRA_AUTH_SECRET,
    audience
  );

describe("the console's login paths", () => {
  it("carry the return destination in `next`", () => {
    const requestUrl = new URL("https://admin.example.com/series?draft=1");

    expect(buildLoginPath("/series?draft=1")).toBe(
      "/login?next=%2Fseries%3Fdraft%3D1"
    );
    expect(buildReturnToPath(requestUrl)).toBe("/series?draft=1");
    expect(buildLoginUrl(requestUrl).toString()).toBe(
      "https://admin.example.com/login?next=%2Fseries%3Fdraft%3D1"
    );
  });
});

describe("hasActiveAdminSessionCookie", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", PUBLIRA_AUTH_SECRET);
  });

  it("accepts a cookie that decrypts and has not expired", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    await expect(hasActiveAdminSessionCookie(cookie, TENANT_ID)).resolves.toBe(
      true
    );
  });

  it("rejects a session issued on another tenant's console", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    await expect(
      hasActiveAdminSessionCookie(
        cookie,
        "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
      )
    ).resolves.toBe(false);
  });

  it("rejects a session the storefront sealed under the same secret", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString(),
      { purpose: "storefront-session", tenantId: TENANT_ID }
    );

    await expect(hasActiveAdminSessionCookie(cookie, TENANT_ID)).resolves.toBe(
      false
    );
  });
});
