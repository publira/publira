import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  readSignInRequest,
  SIGN_IN_REQUEST_COOKIE_NAME,
  startProviderSignIn,
} from "./provider-sign-in";

const { mockCookieSet, mockGetSignInClients } = vi.hoisted(() => ({
  mockCookieSet: vi.fn(),
  mockGetSignInClients: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => {
      const cookie = mockCookieSet.mock.lastCall?.[0];

      return cookie?.name === name ? cookie : undefined;
    },
    set: mockCookieSet,
  }),
  headers: () => new Headers({ host: "platform.example.com" }),
}));

vi.mock("./sign-in-providers", () => ({
  getSignInClients: mockGetSignInClients,
}));

const GOOGLE = {
  clientId: "1-a.apps.googleusercontent.com",
  directoryId: "",
  provider: "google",
};

const MICROSOFT = {
  clientId: "11111111-2222-3333-4444-555555555555",
  directoryId: "66666666-7777-8888-9999-000000000000",
  provider: "microsoft",
};

const LOGIN = { intent: "login", nextPath: "/" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(64));
  vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "https");
  mockGetSignInClients.mockResolvedValue([GOOGLE, MICROSOFT]);
});

describe("startProviderSignIn", () => {
  it.each([
    ["google", "https://accounts.google.com/o/oauth2/v2/auth", GOOGLE.clientId],
    [
      "microsoft",
      `https://login.microsoftonline.com/${MICROSOFT.directoryId}/oauth2/v2.0/authorize`,
      MICROSOFT.clientId,
    ],
  ] as const)(
    "asks %s for an ID token posted back to this console",
    async (provider, endpoint, clientId) => {
      const url = new URL((await startProviderSignIn(provider, LOGIN)) ?? "");
      const request = await readSignInRequest();

      expect(`${url.origin}${url.pathname}`).toBe(endpoint);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        client_id: clientId,
        nonce: request?.nonce,
        redirect_uri: `https://platform.example.com/api/v1/auth/${provider}/callback`,
        response_mode: "form_post",
        response_type: "id_token",
        scope: "openid email profile",
        state: request?.state,
      });
    }
  );

  // The provider posts its answer from its own site.
  it("keeps the request in a cookie a cross-site POST carries, sealed", async () => {
    await startProviderSignIn("google", {
      accessToken: "session-token",
      intent: "link",
    });

    const cookie = mockCookieSet.mock.lastCall?.[0];
    expect(cookie).toMatchObject({
      httpOnly: true,
      maxAge: 600,
      name: SIGN_IN_REQUEST_COOKIE_NAME,
      sameSite: "none",
      secure: true,
    });
    expect(cookie.value).not.toContain("session-token");
  });

  it("starts nothing for a provider without a client", async () => {
    mockGetSignInClients.mockResolvedValue([GOOGLE]);

    await expect(startProviderSignIn("microsoft", LOGIN)).resolves.toBeNull();
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it("keeps no return path that leaves the console", async () => {
    await startProviderSignIn("google", {
      intent: "login",
      nextPath: "//evil.example",
    });

    await expect(readSignInRequest()).resolves.toMatchObject({
      purpose: { intent: "login", nextPath: "/" },
    });
  });
});
