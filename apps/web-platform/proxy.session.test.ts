import {
  encryptSessionPayload,
  proveSessionRejection,
} from "@publira/web-session";
import type { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { mockResolveSetupState } = vi.hoisted(() => ({
  mockResolveSetupState: vi.fn(),
}));

vi.mock("./lib/setup", () => ({
  resolveSetupState: mockResolveSetupState,
}));

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";
const COOKIE_NAME = "publira_web_platform_auth";
const RETURN_TO_HEADER_NAME = "x-publira-return-to";

const sealedCookie = (expiresAt: string): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    { purpose: "platform-session" }
  );

const activeCookie = (): Promise<string> =>
  sealedCookie(Temporal.Now.instant().add({ minutes: 5 }).toString());

/**
 * The proxy only reads `nextUrl`, `url`, `headers`, and `cookies.get`, so a
 * `NextRequest` is more machinery than these cases need.
 */
const request = (url: string, cookie?: string): NextRequest => {
  const nextUrl = Object.assign(new URL(url), {
    clone: () => new URL(url),
  });

  // SAFETY: the proxy reads only the members built here, as the comment on
  // this helper lists, and none of the rest of `NextRequest`.
  return {
    cookies: {
      get: (name: string) =>
        name === COOKIE_NAME && cookie !== undefined
          ? { name, value: cookie }
          : undefined,
    },
    headers: new Headers({ host: new URL(url).host }),
    nextUrl,
    url,
  } as NextRequest;
};

const deletedCookieNames = (response: { headers: Headers }): string[] =>
  response.headers
    .getSetCookie()
    .filter((value) => /Max-Age=0|Expires=Thu, 01 Jan 1970/u.test(value))
    .map((value) => value.split("=")[0]);

describe("web-platform proxy session handling", () => {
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

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveSetupState.mockResolvedValue({
      completed: true,
      defaultLocale: "ja",
    });
  });

  it("clears undecryptable cookies without allowing protected routes", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/tenants", "not-a-session")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("clears expired cookies without allowing protected routes", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().subtract({ minutes: 1 }).toString()
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/tenants", cookie)
    );

    expect(response.status).toBe(307);
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("allows protected routes with valid cookies and adds the return path", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/tenants?token=abc", cookie)
    );

    expect(response.headers.get("location")).toBeNull();
    expect(
      response.headers.get(`x-middleware-request-${RETURN_TO_HEADER_NAME}`)
    ).toBe("/tenants?token=abc");
  });

  it("rewrites a protected page onto the locale and keeps the public path as the return path", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/tenants?token=abc", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://platform.example.com/ja/tenants?token=abc"
    );
    expect(
      response.headers.get(`x-middleware-request-${RETURN_TO_HEADER_NAME}`)
    ).toBe("/tenants?token=abc");
  });

  it("rewrites the dashboard onto the bare locale segment", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://platform.example.com/ja"
    );
  });

  /**
   * The path never selects the language: a URL that already starts with a
   * locale is rewritten like any other, so it lands under a second locale
   * segment that matches no route and answers 404.
   */
  it("rewrites a path that starts with a locale like any other", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/en/tenants", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://platform.example.com/ja/en/tenants"
    );
  });

  // A Route Handler cannot read `next/root-params`, so it stays at the root of
  // `app/` and the request reaches it on the path it arrived on.
  it("lets a signed-in request through to the audit log export unrewritten", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/api/v1/audit-logs/csv", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(
      response.headers.get(`x-middleware-request-${RETURN_TO_HEADER_NAME}`)
    ).toBe("/api/v1/audit-logs/csv");
  });

  it("lets a valid cookie through to /.well-known/change-password and keeps it", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://platform.example.com/.well-known/change-password",
        cookie
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(deletedCookieNames(response)).toEqual([]);
  });

  /**
   * Without the marker the console keeps handing the same dead cookie back to
   * the API: it still decrypts and has not reached its local expiry, so the
   * proxy waves every protected route through to a page that redirects here
   * again, forever. The proxy is the only place that can drop
   * it, because a page cannot write cookies while it renders.
   */
  it("clears the cookie for expiry-related /login routes", async () => {
    const cookie = await activeCookie();
    const proof = await proveSessionRejection(cookie, PUBLIRA_AUTH_SECRET);
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://platform.example.com/login?next=%2Ftenants&reason=session_revoked&proof=${proof}`,
        cookie
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  // A link from another site reaches `/login` with whatever query it likes,
  // and the browser sends the cookie on that navigation: the marker alone must
  // not end a session that still stands.
  it("keeps the cookie on a /login that carries the marker without a proof", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://platform.example.com/login?next=%2Ftenants&reason=session_revoked",
        cookie
      )
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("keeps a cookie a later sign-in wrote over the one the proof was for", async () => {
    const rejected = await activeCookie();
    const proof = await proveSessionRejection(rejected, PUBLIRA_AUTH_SECRET);
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://platform.example.com/login?next=%2Ftenants&reason=session_revoked&proof=${proof}`,
        cookie
      )
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("keeps the cookie for /login routes without a marker", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/login", cookie)
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("does not apply the expiry marker to protected routes", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://platform.example.com/tenants?reason=session_revoked",
        cookie
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("clears invalid cookies and redirects to /setup when setup is incomplete", async () => {
    mockResolveSetupState.mockResolvedValue({
      completed: false,
      defaultLocale: "ja",
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://platform.example.com/tenants", "not-a-session")
    );

    expect(response.headers.get("location")).toContain("/setup");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });
});
