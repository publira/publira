import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The attributes `cookies().set` was given beside the name and the value. */
interface CookieAttributes {
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: string;
  secure?: boolean;
}

const { cookieDeletions, cookieJar } = vi.hoisted(() => ({
  cookieJar: new Map<string, { options: CookieAttributes; value: string }>(),
  cookieDeletions: new Map<string, CookieAttributes | undefined>(),
}));

/** Whether `cookies().delete` was named the cookie rather than its options. */
const isCookieName = (
  options: string | ({ name: string } & CookieAttributes)
): options is string => typeof options === "string";

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: (options: string | ({ name: string } & CookieAttributes)) => {
      if (isCookieName(options)) {
        cookieDeletions.set(options, undefined);
      } else {
        const { name, ...attributes } = options;
        cookieDeletions.set(name, attributes);
      }

      cookieJar.delete(isCookieName(options) ? options : options.name);
    },
    get: (name: string) => {
      const cookie = cookieJar.get(name);

      return cookie ? { name, value: cookie.value } : undefined;
    },
    set: ({
      name,
      value,
      ...options
    }: CookieAttributes & { name: string; value: string }) => {
      cookieJar.set(name, { options, value });
    },
  }),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const signInRequest = {
  intent: "login" as const,
  locale: "en" as const,
  nonce: "nonce-value",
  provider: "google" as const,
  redirectUri: "https://reader.example/api/v1/auth/google/callback",
  returnTo: "/series",
  state: "state-value",
  tenantId,
};

describe("social sign-in", () => {
  beforeEach(() => {
    cookieJar.clear();
    cookieDeletions.clear();
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(32));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends Google an ID token request answered by a form post", async () => {
    const { buildAuthorizationUrl } = await import("./social-sign-in");

    const url = new URL(
      buildAuthorizationUrl({
        clientId: "web-client",
        nonce: "nonce-value",
        provider: "google",
        redirectUri: signInRequest.redirectUri,
        state: "state-value",
      })
    );

    expect(url.origin + url.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "web-client",
      nonce: "nonce-value",
      redirect_uri: signInRequest.redirectUri,
      response_mode: "form_post",
      response_type: "id_token",
      scope: "openid email profile",
      state: "state-value",
    });
  });

  it("sends any Microsoft account an ID token request answered by a form post", async () => {
    const { buildAuthorizationUrl } = await import("./social-sign-in");

    const redirectUri = "https://reader.example/api/v1/auth/microsoft/callback";

    const url = new URL(
      buildAuthorizationUrl({
        redirectUri,
        clientId: "microsoft-client",
        nonce: "nonce-value",
        provider: "microsoft",
        state: "state-value",
      })
    );

    expect(url.origin + url.pathname).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "microsoft-client",
      nonce: "nonce-value",
      redirect_uri: redirectUri,
      response_mode: "form_post",
      response_type: "id_token",
      scope: "openid email profile",
      state: "state-value",
    });
  });

  it("asks Apple for a code beside the ID token, and for the name", async () => {
    const { buildAuthorizationUrl } = await import("./social-sign-in");

    const url = new URL(
      buildAuthorizationUrl({
        clientId: "com.example.web",
        nonce: "nonce-value",
        provider: "apple",
        redirectUri: "https://reader.example/api/v1/auth/apple/callback",
        state: "state-value",
      })
    );

    expect(url.origin + url.pathname).toBe(
      "https://appleid.apple.com/auth/authorize"
    );
    expect(url.searchParams.get("response_type")).toBe("code id_token");
    expect(url.searchParams.get("response_mode")).toBe("form_post");
    expect(url.searchParams.get("scope")).toBe("name email");
    expect(url.searchParams.get("client_id")).toBe("com.example.web");
  });

  it("reads back the nonce and state it kept, from a cookie the provider's post carries", async () => {
    const {
      readSignInRequest,
      SIGN_IN_REQUEST_COOKIE_NAME,
      writeSignInRequest,
    } = await import("./social-sign-in");

    await writeSignInRequest(signInRequest);

    const stored = cookieJar.get(SIGN_IN_REQUEST_COOKIE_NAME);
    expect(stored?.value).not.toContain("nonce-value");
    expect(stored?.options).toMatchObject({
      httpOnly: true,
      path: "/",
      sameSite: "none",
      secure: true,
    });
    await expect(readSignInRequest()).resolves.toEqual(signInRequest);
  });

  it("answers null for a cookie this deployment did not seal", async () => {
    const { readSignInRequest, SIGN_IN_REQUEST_COOKIE_NAME } =
      await import("./social-sign-in");

    cookieJar.set(SIGN_IN_REQUEST_COOKIE_NAME, {
      options: {},
      value: "not-a-sealed-value",
    });

    await expect(readSignInRequest()).resolves.toBeNull();
  });

  it("answers null for a request sealed with another key", async () => {
    const { encryptPayload } = await import("@publira/web-session");

    const { readSignInRequest, SIGN_IN_REQUEST_COOKIE_NAME } =
      await import("./social-sign-in");

    cookieJar.set(SIGN_IN_REQUEST_COOKIE_NAME, {
      options: {},
      value: await encryptPayload(
        signInRequest,
        "b".repeat(32),
        "storefront-sign-in-request"
      ),
    });

    await expect(readSignInRequest()).resolves.toBeNull();
  });

  it.each([
    ["an off-site returnTo", { returnTo: "https://evil.example" }],
    ["an invalid tenant id", { tenantId: "x" }],
  ])(
    "answers null for a correctly sealed request with %s",
    async (_, changes) => {
      const { encryptPayload } = await import("@publira/web-session");

      const { readSignInRequest, SIGN_IN_REQUEST_COOKIE_NAME } =
        await import("./social-sign-in");

      cookieJar.set(SIGN_IN_REQUEST_COOKIE_NAME, {
        options: {},
        value: await encryptPayload(
          { ...signInRequest, ...changes },
          "a".repeat(32),
          "storefront-sign-in-request"
        ),
      });

      await expect(readSignInRequest()).resolves.toBeNull();
    }
  );

  it("spends the request", async () => {
    const { clearSignInRequest, readSignInRequest, writeSignInRequest } =
      await import("./social-sign-in");

    await writeSignInRequest(signInRequest);

    await clearSignInRequest();

    await expect(readSignInRequest()).resolves.toBeNull();
  });

  it("keeps a sign-in waiting for consent in a same-site cookie", async () => {
    const {
      PENDING_SIGN_UP_COOKIE_NAME,
      readPendingSignUp,
      writePendingSignUp,
    } = await import("./social-sign-in");

    const pending = {
      authorizationCode: "",
      idToken: "header.payload.signature",
      locale: "en" as const,
      name: "",
      nonce: "nonce-value",
      provider: "google" as const,
      redirectUri: signInRequest.redirectUri,
      returnTo: "/",
      tenantId,
    };

    await writePendingSignUp(pending);

    // Apple's authorization code lives five minutes and is exchanged only
    // once the account is created, so the wait for consent ends before it.
    expect(cookieJar.get(PENDING_SIGN_UP_COOKIE_NAME)?.options).toMatchObject({
      httpOnly: true,
      maxAge: 240,
      sameSite: "lax",
    });
    await expect(readPendingSignUp()).resolves.toEqual(pending);
  });

  it("answers null for a pending sign-up sealed with another key", async () => {
    const { encryptPayload } = await import("@publira/web-session");

    const { PENDING_SIGN_UP_COOKIE_NAME, readPendingSignUp } =
      await import("./social-sign-in");

    cookieJar.set(PENDING_SIGN_UP_COOKIE_NAME, {
      options: {},
      value: await encryptPayload(
        {
          authorizationCode: "",
          idToken: "header.payload.signature",
          locale: "en",
          name: "",
          nonce: "nonce-value",
          provider: "google",
          redirectUri: signInRequest.redirectUri,
          returnTo: "/",
          tenantId,
        },
        "b".repeat(32),
        "storefront-pending-sign-up"
      ),
    });

    await expect(readPendingSignUp()).resolves.toBeNull();
  });

  it.each([
    ["an off-site returnTo", { returnTo: "https://evil.example" }],
    ["an invalid tenant id", { tenantId: "x" }],
  ])(
    "answers null for a correctly sealed pending sign-up with %s",
    async (_, changes) => {
      const { encryptPayload } = await import("@publira/web-session");

      const { PENDING_SIGN_UP_COOKIE_NAME, readPendingSignUp } =
        await import("./social-sign-in");

      cookieJar.set(PENDING_SIGN_UP_COOKIE_NAME, {
        options: {},
        value: await encryptPayload(
          {
            authorizationCode: "",
            idToken: "header.payload.signature",
            locale: "en",
            name: "",
            nonce: "nonce-value",
            provider: "google",
            redirectUri: signInRequest.redirectUri,
            returnTo: "/",
            tenantId,
            ...changes,
          },
          "a".repeat(32),
          "storefront-pending-sign-up"
        ),
      });

      await expect(readPendingSignUp()).resolves.toBeNull();
    }
  );

  it("clears the pending sign-up cookie", async () => {
    const {
      clearPendingSignUp,
      PENDING_SIGN_UP_COOKIE_NAME,
      writePendingSignUp,
    } = await import("./social-sign-in");

    await writePendingSignUp({
      authorizationCode: "",
      idToken: "header.payload.signature",
      locale: "en",
      name: "",
      nonce: "nonce-value",
      provider: "google",
      redirectUri: signInRequest.redirectUri,
      returnTo: "/",
      tenantId,
    });

    await clearPendingSignUp();

    expect(cookieJar.has(PENDING_SIGN_UP_COOKIE_NAME)).toBe(false);
    expect(cookieDeletions.get(PENDING_SIGN_UP_COOKIE_NAME)).toEqual({
      path: "/",
      secure: false,
    });
  });

  it("compares the echoed state in full", async () => {
    const { isExpectedState } = await import("./social-sign-in");

    expect(isExpectedState("state-value", "state-value")).toBe(true);
    expect(isExpectedState("state-value", "state-valu")).toBe(false);
    expect(isExpectedState("state-value", "state-other")).toBe(false);
  });

  it("draws a fresh secret each time", async () => {
    const { signInSecret } = await import("./social-sign-in");

    expect(signInSecret()).not.toBe(signInSecret());
    expect(signInSecret()).toMatch(/^[\w-]{43}$/u);
  });
});

describe("social sign-in under the __Host- name", () => {
  const PREFIXED = "__Host-publira_web_storefront_sign_in";
  const PLAIN = "publira_web_storefront_sign_in";

  beforeEach(() => {
    cookieJar.clear();
    cookieDeletions.clear();
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "https");
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(32));
    vi.stubEnv("PUBLIRA_COOKIE_SUFFIX", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** A request sealed as a sibling host on a shared parent domain could. */
  const plantPlainRequest = async (state: string): Promise<void> => {
    const { encryptPayload } = await import("@publira/web-session");

    cookieJar.set(PLAIN, {
      options: { path: "/api/v1/auth" },
      value: await encryptPayload(
        { ...signInRequest, state },
        "a".repeat(32),
        "storefront-sign-in-request"
      ),
    });
  };

  it("keeps the request under the prefixed name alone, at the path the prefix requires", async () => {
    const { writeSignInRequest } = await import("./social-sign-in");

    await writeSignInRequest(signInRequest);

    expect([...cookieJar.keys()]).toEqual([PREFIXED]);
    expect(cookieJar.get(PREFIXED)?.options).toMatchObject({
      path: "/",
      sameSite: "none",
      secure: true,
    });
  });

  it("checks a callback against the request kept under the prefixed name, not one under the plain name", async () => {
    const { readSignInRequest, writeSignInRequest } =
      await import("./social-sign-in");

    await writeSignInRequest(signInRequest);
    await plantPlainRequest("planted-state");

    await expect(readSignInRequest()).resolves.toEqual(signInRequest);
  });

  it("finds no request where only the plain name holds one", async () => {
    const { readSignInRequest } = await import("./social-sign-in");

    await plantPlainRequest("planted-state");

    await expect(readSignInRequest()).resolves.toBeNull();
  });

  it("spends the request under the prefixed name alone", async () => {
    const { clearSignInRequest, writeSignInRequest } =
      await import("./social-sign-in");

    await writeSignInRequest(signInRequest);
    await clearSignInRequest();

    expect(cookieJar.has(PREFIXED)).toBe(false);
    expect([...cookieDeletions.entries()]).toEqual([
      [PREFIXED, { path: "/", secure: true }],
    ]);
  });
});
