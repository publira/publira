import { encryptSessionPayload } from "@publira/web-session";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  hasActivePlatformSessionCookie,
} from "./auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

describe("the console's login paths", () => {
  it("carry the return destination in `next`", () => {
    const requestUrl = new URL("https://platform.example.com/users?status=x");

    expect(buildLoginPath("/users?status=x")).toBe(
      "/login?next=%2Fusers%3Fstatus%3Dx"
    );
    expect(buildReturnToPath(requestUrl)).toBe("/users?status=x");
    expect(buildLoginUrl(requestUrl).toString()).toBe(
      "https://platform.example.com/login?next=%2Fusers%3Fstatus%3Dx"
    );
  });
});

const sealed = (expiresAt: string): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    { purpose: "platform-session" }
  );

describe("hasActivePlatformSessionCookie", () => {
  // `process.env` is shared by every file in the same Vitest worker, so the
  // secret has to be put back or a later file inherits it.
  let originalAuthSecret: string | undefined;

  beforeAll(() => {
    originalAuthSecret = process.env.PUBLIRA_AUTH_SECRET;
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  afterAll(() => {
    if (originalAuthSecret === undefined) {
      delete process.env.PUBLIRA_AUTH_SECRET;

      return;
    }

    process.env.PUBLIRA_AUTH_SECRET = originalAuthSecret;
  });

  it("accepts a session sealed for this console, and no missing cookie", async () => {
    const active = await sealed(
      Temporal.Now.instant().add({ minutes: 5 }).toString()
    );

    await expect(hasActivePlatformSessionCookie(active)).resolves.toBe(true);
    await expect(hasActivePlatformSessionCookie()).resolves.toBe(false);
  });

  it("does not accept a session another app sealed under the same secret", async () => {
    const tenantSession = await encryptSessionPayload(
      {
        accessToken: "header.payload.signature",
        expiresAt: Temporal.Now.instant().add({ minutes: 5 }).toString(),
      },
      PUBLIRA_AUTH_SECRET,
      {
        purpose: "admin-session",
        tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }
    );

    await expect(hasActivePlatformSessionCookie(tenantSession)).resolves.toBe(
      false
    );
  });
});
