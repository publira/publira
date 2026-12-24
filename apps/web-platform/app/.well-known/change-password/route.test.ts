import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PLATFORM_SESSION_AUDIENCE,
  PLATFORM_SESSION_COOKIE_NAME,
} from "#lib/auth-shared";

import { GET } from "./route";

const URL_UNDER_TEST =
  "https://platform.example.com/.well-known/change-password";

const get = async (cookie?: string) => {
  const response = await GET(
    new NextRequest(URL_UNDER_TEST, {
      headers: cookie
        ? { cookie: `${PLATFORM_SESSION_COOKIE_NAME}=${cookie}` }
        : {},
    })
  );

  return {
    location: new URL(response.headers.get("Location") ?? "", URL_UNDER_TEST)
      .href,
    status: response.status,
  };
};

const sessionCookie = (expiresAt: string): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "access-token", expiresAt },
    resolveAuthSecret(),
    PLATFORM_SESSION_AUDIENCE
  );

describe("GET /.well-known/change-password", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a-test-secret-of-at-least-32-bytes");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends a signed-in operator to the password change form with a temporary redirect", async () => {
    await expect(
      get(await sessionCookie("2999-01-01T00:00:00Z"))
    ).resolves.toEqual({
      location: "https://platform.example.com/account#change-password",
      status: 302,
    });
  });

  it("sends an operator who is signed out to the password reset screen", async () => {
    const reset = {
      location: "https://platform.example.com/reset-password",
      status: 302,
    };

    await expect(get()).resolves.toEqual(reset);
    await expect(
      get(await sessionCookie("2000-01-01T00:00:00Z"))
    ).resolves.toEqual(reset);
  });
});
