import { getLocales } from "@publira/i18n";
import {
  encryptSessionPayload,
  proveSessionRejection,
} from "@publira/web-session";
import { unstable_doesMiddlewareMatch as doesMiddlewareMatch } from "next/experimental/testing/server";
import type { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GoogleTagGatewayModule from "./lib/google-tag-gateway";
import type { RateLimitDecision } from "./lib/request-rate-limit";
import { proxy as storefrontProxy } from "./proxy";

const {
  mockChargeSearchPage,
  mockForwardToGoogleTagGateway,
  mockResolveGoogleTagGateway,
  mockResolvePublishedPageSlugs,
  mockResolveScriptPolicy,
  mockResolveTenant,
} = vi.hoisted(() => ({
  mockChargeSearchPage: vi.fn<(client: string) => Promise<RateLimitDecision>>(),
  mockForwardToGoogleTagGateway: vi.fn(),
  mockResolveGoogleTagGateway: vi.fn(),
  mockResolvePublishedPageSlugs:
    vi.fn<(tenantId: string) => Promise<ReadonlySet<string> | null>>(),
  mockResolveScriptPolicy: vi.fn(),
  mockResolveTenant: vi.fn(),
}));

vi.mock("./lib/api-client", () => ({
  apiClient: {},
}));

vi.mock("./lib/tenant-resolution", () => ({
  SUSPENDED_TENANT: "suspended",
  createTenantResolver: () => mockResolveTenant,
}));

vi.mock("./lib/published-page-slugs", () => ({
  createPublishedPageSlugResolver: () => mockResolvePublishedPageSlugs,
}));

vi.mock("./lib/google-tag-gateway", async (importOriginal) => ({
  ...(await importOriginal<typeof GoogleTagGatewayModule>()),
  createGoogleTagRoutingResolver: () => ({
    resolveGateway: mockResolveGoogleTagGateway,
    resolveScriptPolicy: mockResolveScriptPolicy,
  }),
}));

vi.mock("./lib/google-tag-gateway-proxy", () => ({
  forwardToGoogleTagGateway: mockForwardToGoogleTagGateway,
}));

vi.mock("./lib/search-page-rate-limit", () => ({
  createSearchPageLimiter: () => mockChargeSearchPage,
}));

beforeEach(() => {
  mockChargeSearchPage.mockResolvedValue({ allowed: true });
  mockResolveGoogleTagGateway.mockResolvedValue(null);
  mockResolveScriptPolicy.mockResolvedValue({ enforceScriptCsp: false });
  mockResolvePublishedPageSlugs.mockResolvedValue(
    new Set(["/authors-wanted", "/privacy"])
  );
});

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COOKIE_NAME = "publira_web_storefront_auth";

const sealedCookie = (
  expiresAt: string,
  tenantId: string = TENANT_ID
): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    { purpose: "storefront-session", tenantId }
  );

/**
 * The proxy only reads `nextUrl`, `url`, `headers`, and `cookies.get`, so a
 * `NextRequest` is more machinery than these cases need.
 */
const request = (
  url: string,
  cookies: Readonly<Record<string, string>> = {}
): NextRequest => {
  const nextUrl = Object.assign(new URL(url), {
    clone: () => new URL(url),
  });

  // SAFETY: the proxy reads only `nextUrl`, `url`, `headers`, and
  // `cookies.get` of its request, and each is given here.
  return {
    cookies: {
      get: (name: string) =>
        Object.hasOwn(cookies, name)
          ? { name, value: cookies[name] }
          : undefined,
    },
    headers: new Headers({ host: new URL(url).host }),
    method: "GET",
    nextUrl,
    url,
  } as NextRequest;
};

const RESOLVED_LOCALE_COOKIE = "publira_resolved_locale";

const resolvedLocaleCookie = (response: {
  headers: Headers;
}): string | undefined =>
  response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${RESOLVED_LOCALE_COOKIE}=`));

const deletedCookieNames = (response: { headers: Headers }): string[] =>
  response.headers
    .getSetCookie()
    .filter((value) => /Max-Age=0|Expires=Thu, 01 Jan 1970/u.test(value))
    .map((value) => value.split("=")[0]);

describe("web-storefront script policy", () => {
  beforeEach(() => {
    mockResolveScriptPolicy.mockClear();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("leaves the default header in place when enforcement is disabled", async () => {
    const response = await storefrontProxy(
      request("https://shop.example.com/")
    );

    expect(response.headers.has("Content-Security-Policy")).toBe(false);
    expect(mockResolveScriptPolicy).toHaveBeenCalledWith(TENANT_ID);
  });

  it("enforces trusted script sources on documents and excludes the tenant's analytics origin from sign-in", async () => {
    mockResolveScriptPolicy.mockResolvedValue({
      enforceScriptCsp: true,
      serverContainerOrigin: "https://sgtm.example.com",
    });

    const catalogue = await storefrontProxy(
      request("https://shop.example.com/")
    );

    const login = await storefrontProxy(
      request("https://shop.example.com/login")
    );

    const cataloguePolicy = catalogue.headers.get("Content-Security-Policy");
    const loginPolicy = login.headers.get("Content-Security-Policy");

    expect(cataloguePolicy).toContain("script-src 'self'");
    expect(cataloguePolicy).toContain("https://sgtm.example.com");
    expect(loginPolicy).toContain("script-src 'self'");
    expect(loginPolicy).not.toContain("https://sgtm.example.com");
    expect(catalogue.headers.has("Content-Security-Policy-Report-Only")).toBe(
      false
    );
  });
});

describe("web-storefront proxy session handling", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Member pages without cookies are sent to login", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/settings"));

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    // `returnTo` travels with the locale prefix removed.
    expect(location.searchParams.get("returnTo")).toBe("/settings");
  });

  it("opens the page a mail's unsubscribe link lands on without a session", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://shop.example.com/settings/notifications/unsubscribe?token=abc"
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/settings/notifications/unsubscribe`
    );
  });

  it("still sends the notification preferences to login without a session", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/settings/notifications")
    );

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe(
      "/login"
    );
  });

  it("The announcements page is read without a session", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/announcements")
    );

    expect(response.headers.get("location")).toBeNull();
  });

  it("Sending to login keeps reader locale", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/en/settings")
    );

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("returnTo")).toBe("/settings");
  });

  it("Cookies that cannot be decrypted will be deleted when sent from the member page.", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/settings", {
        [COOKIE_NAME]: "not-a-session",
      })
    );

    expect(response.headers.get("location")).toContain("/login");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("sends a session issued on another tenant's site from a member page to login and deletes it", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 1 }).toString(),
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/settings", { [COOKIE_NAME]: cookie })
    );

    expect(response.headers.get("location")).toContain("/login");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("If you open /login with a valid session, return to member page", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 1 }).toString()
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/login", { [COOKIE_NAME]: cookie })
    );

    expect(new URL(response.headers.get("location") ?? "").pathname).toBe(
      "/my"
    );
  });

  /**
   * The loop this guards against: a session revoked elsewhere still decrypts and
   * has not reached its local expiry, so without the marker the proxy would read
   * it as active, bounce `/login` back to `/my`, and `/my` would redirect to
   * `/login` again — forever.
   */
  it("renders /login for a rejected session and deletes its cookie", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 1 }).toString()
    );

    const proof = await proveSessionRejection(cookie, PUBLIRA_AUTH_SECRET);

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://shop.example.com/login?returnTo=%2Fmy&reason=session_revoked&proof=${proof}`,
        { [COOKIE_NAME]: cookie }
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  // A link from another site reaches `/login` with whatever query it likes,
  // and the browser sends the cookie on that navigation: the marker alone must
  // not end a session that still stands.
  it("treats /login with the marker but no proof as any other /login", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 1 }).toString()
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://shop.example.com/login?returnTo=%2Fmy&reason=session_revoked",
        { [COOKIE_NAME]: cookie }
      )
    );

    expect(new URL(response.headers.get("location") ?? "").pathname).toBe(
      "/my"
    );
    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("keeps a cookie a later sign-in wrote over the one the proof was for", async () => {
    const expiresAt = Temporal.Now.instant().add({ minutes: 1 }).toString();

    const proof = await proveSessionRejection(
      await sealedCookie(expiresAt),
      PUBLIRA_AUTH_SECRET
    );

    const cookie = await sealedCookie(expiresAt);

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://shop.example.com/login?returnTo=%2Fmy&reason=session_revoked&proof=${proof}`,
        { [COOKIE_NAME]: cookie }
      )
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("ignores the marker on a member page", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 1 }).toString()
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/settings?reason=session_revoked", {
        [COOKIE_NAME]: cookie,
      })
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toEqual([]);
  });
});

describe("web-storefront proxy locale routing", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Rewrite path with locale under tenant and locale", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/en/series/SR01")
    );

    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en/series/SR01`
    );
  });

  it("Slugs for individual pages are posted to /page under locale", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/en/privacy")
    );

    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en/page/privacy`
    );
  });

  it("Rewrite URL without locale to internal route of tenant's default locale", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/series"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/series`
    );
  });

  // The default locale is a tenant setting rather than a constant of this app,
  // so a locale-less URL on an `en` tenant must not fall back to `/ja`.
  it("For tenants whose default locale is en, rewrite URLs without locale as en.", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/series"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en/series`
    );
  });

  it("Rewrite the top as en even if the default locale is en.", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en`
    );
  });

  it("URLs that specify the default locale are sent to the regular URL with the path and query preserved.", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/ja/series/SR01?source=bookmark")
    );

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/series/SR01");
    expect(location.search).toBe("?source=bookmark");
  });

  it("Send /en to the regular URL even if the default locale is en for tenants", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/en/series/SR01?source=bookmark")
    );

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/series/SR01");
    expect(location.search).toBe("?source=bookmark");
  });

  // A URL that names a locale is the reader's own choice, so it is never pulled
  // back to the default locale.
  it("Even if the default locale is en, /ja URLs are delivered as is.", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/ja/series"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/series`
    );
  });

  // A language the tenant switched off still has bookmarks and search results
  // pointing at it, so its prefix lands on the same page in the default rather
  // than on a 404.
  it("Send a locale the tenant does not offer to the regular URL with the path and query preserved", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: ["ja", "en"],
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/ko/series/SR01?source=bookmark")
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/series/SR01");
    expect(location.search).toBe("?source=bookmark");
    expect(resolvedLocaleCookie(response)).toContain(
      `${RESOLVED_LOCALE_COOKIE}=ja`
    );
  });

  it("Serve a locale the tenant offers under its prefix", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: ["ja", "en"],
      tenantId: TENANT_ID,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/en/series/SR01")
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en/series/SR01`
    );
  });

  // The language a locale-less URL is served in is the tenant's saved setting,
  // so a read that cannot produce it has no second choice to fall back on.
  // Serving the request anyway would put some other language under a URL the
  // reader will bookmark as this tenant's own.
  it("Fail a URL without locale when the tenant read is unavailable", async () => {
    mockResolveTenant.mockRejectedValue(new Error("upstream unavailable"));
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/series"));

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
  });

  // `createTenantResolver` refuses a stored code this build serves no catalog
  // for, and the proxy has nothing to do with that refusal but report it.
  it("Fail a URL without locale when the stored default locale has no catalog", async () => {
    mockResolveTenant.mockRejectedValue(
      new Error("tenant default locale is not supported: fr")
    );
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/"));

    expect(response.status).toBe(503);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it.each(["/series", "/.well-known/change-password"])(
    "Answer 404 on %s when the host resolves to no tenant",
    async (pathname) => {
      mockResolveTenant.mockResolvedValue(null);
      const { proxy } = await import("./proxy");

      const response = await proxy(
        request(`https://unknown.example.com${pathname}`)
      );

      expect(response.status).toBe(404);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    }
  );

  it("Answer every page of a suspended tenant with a 503 saying the site is unavailable", async () => {
    mockResolveTenant.mockResolvedValue("suspended");
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://paused.example.com/series"));

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toContain(
      "<h1>This site is unavailable</h1>"
    );
  });

  it("Write a suspended tenant's page in the language the URL names", async () => {
    mockResolveTenant.mockResolvedValue("suspended");
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://paused.example.com/ja/series")
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("content-language")).toBe("ja");
  });

  it("Answer a suspended tenant's machine-facing paths with the same 503", async () => {
    mockResolveTenant.mockResolvedValue("suspended");
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://paused.example.com/theme.css")
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("Hand a route a malformed escape sequence as text it can decode", async () => {
    const response = await storefrontProxy(
      request("https://shop.example.com/en/tags/%E6%81")
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://shop.example.com/${TENANT_ID}/en/tags/%25E6%2581`
    );
  });

  it("Leave a well-formed escape sequence as it is", async () => {
    const response = await storefrontProxy(
      request("https://shop.example.com/en/tags/%E6%81%8B%E6%84%9B")
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://shop.example.com/${TENANT_ID}/en/tags/%E6%81%8B%E6%84%9B`
    );
  });

  it("theme.css and normal Route Handler do not include locale", async () => {
    const { proxy } = await import("./proxy");

    const theme = await proxy(request("https://shop.example.com/theme.css"));
    const route = await proxy(request("https://shop.example.com/api/v1/views"));

    expect(theme.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/theme.css`
    );
    expect(route.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/api/v1/views`
    );
  });

  it.each(["/robots.txt", "/sitemap.xml", "/sitemap/1.xml"])(
    "rewrites the crawler document %s to the tenant without a locale",
    async (pathname) => {
      const { proxy } = await import("./proxy");

      const response = await proxy(
        request(`https://shop.example.com${pathname}`)
      );

      expect(response.headers.get("x-middleware-rewrite")).toContain(
        `/${TENANT_ID}${pathname}`
      );
    }
  );

  it("serves every /.well-known path on the tenant without a locale or a redirect", async () => {
    const { proxy } = await import("./proxy");

    const documents = [
      "assetlinks.json",
      "apple-app-site-association",
      "change-password",
    ];

    const responses = await Promise.all(
      documents.map((document) =>
        proxy(request(`https://shop.example.com/.well-known/${document}`))
      )
    );

    for (const [index, response] of responses.entries()) {
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite")).toBe(
        `https://shop.example.com/${TENANT_ID}/.well-known/${documents[index]}`
      );
    }
  });
});

describe("web-storefront proxy retired paths", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Send /authors to /creators permanently", async () => {
    const { proxy } = await import("./proxy");

    const list = await proxy(request("https://shop.example.com/authors"));

    const detail = await proxy(
      request("https://shop.example.com/authors/CR01?token=djF8Zg")
    );

    expect(list.status).toBe(308);
    expect(new URL(list.headers.get("location") ?? "").pathname).toBe(
      "/creators"
    );
    expect(detail.status).toBe(308);
    const detailLocation = new URL(detail.headers.get("location") ?? "");
    expect(detailLocation.pathname).toBe("/creators/CR01");
    expect(detailLocation.search).toBe("?token=djF8Zg");
  });

  // The move is permanent; the locale prefix is a tenant setting, so the
  // request the reader made is answered in the language it named and the
  // redundant default prefix is dropped by the temporary redirect afterwards.
  it("Keep the locale prefix on the moved path", async () => {
    const { proxy } = await import("./proxy");

    const prefixed = await proxy(
      request("https://shop.example.com/en/authors/CR01")
    );

    const defaultPrefixed = await proxy(
      request("https://shop.example.com/ja/authors")
    );

    expect(prefixed.status).toBe(308);
    expect(new URL(prefixed.headers.get("location") ?? "").pathname).toBe(
      "/en/creators/CR01"
    );
    expect(defaultPrefixed.status).toBe(308);
    expect(
      new URL(defaultPrefixed.headers.get("location") ?? "").pathname
    ).toBe("/ja/creators");
  });

  it("Leave /creators and a slug that merely starts with the old name alone", async () => {
    const { proxy } = await import("./proxy");

    const moved = await proxy(request("https://shop.example.com/creators"));

    const slug = await proxy(
      request("https://shop.example.com/authors-wanted")
    );

    expect(moved.headers.get("location")).toBeNull();
    expect(moved.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/creators`
    );
    expect(slug.headers.get("location")).toBeNull();
    expect(slug.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/page/authors-wanted`
    );
  });
});

describe("web-storefront proxy published pages", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Serve a page at a path the site also routes", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(
      new Set(["/contact", "/series"])
    );
    const { proxy } = await import("./proxy");

    const series = await proxy(request("https://shop.example.com/series"));
    const contact = await proxy(request("https://shop.example.com/en/contact"));

    expect(series.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/page/series`
    );
    expect(contact.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/en/page/contact`
    );
  });

  it("Serve a page at a member path without sending the reader to login", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(new Set(["/my"]));
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/my"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/page/my`
    );
  });

  it("Serve a page at a retired path instead of redirecting it", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(new Set(["/authors"]));
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/authors"));

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/page/authors`
    );
  });

  it("Still drop the redundant default prefix from a page's URL", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(new Set(["/series"]));
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/ja/series"));

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe(
      "/series"
    );
  });

  it("Send a path no page has to the app's routes", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(new Set(["/privacy"]));
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/new-feature")
    );

    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/new-feature`
    );
  });

  it("Send every path to the app's routes when the slugs cannot be read", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(null);
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/privacy"));

    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/privacy`
    );
  });
});

/** {@link request}, from the reader `forwardedFor` names. */
const searchRequest = (url: string, forwardedFor: string): NextRequest => {
  const searchPageRequest = request(url);
  searchPageRequest.headers.set("x-forwarded-for", forwardedFor);

  return searchPageRequest;
};

describe("web-storefront proxy search page limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChargeSearchPage.mockResolvedValue({ allowed: true });
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Charge the search page to the reader's address", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      searchRequest(
        "https://shop.example.com/search?q=a",
        "203.0.113.7, 10.0.0.2"
      )
    );

    expect(mockChargeSearchPage).toHaveBeenCalledWith("203.0.113.7");
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/search`
    );
  });

  it("Charge the search page to the /64 an IPv6 reader's address is in", async () => {
    const { proxy } = await import("./proxy");

    await proxy(
      searchRequest(
        "https://shop.example.com/search?q=a",
        "2001:db8:1:2:aaaa:bbbb:cccc:dddd, 10.0.0.2"
      )
    );

    expect(mockChargeSearchPage).toHaveBeenCalledWith("2001:db8:1:2::/64");
  });

  it("Charge the search page under a locale prefix", async () => {
    const { proxy } = await import("./proxy");

    await proxy(
      searchRequest("https://shop.example.com/en/search", "203.0.113.7")
    );

    expect(mockChargeSearchPage).toHaveBeenCalledWith("203.0.113.7");
  });

  it("Answer 429 with Retry-After past the limit", async () => {
    mockChargeSearchPage.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 4,
    });
    const { proxy } = await import("./proxy");

    const response = await proxy(
      searchRequest("https://shop.example.com/search?q=b", "203.0.113.7")
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("4");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("Charge no other page", async () => {
    const { proxy } = await import("./proxy");

    await proxy(
      searchRequest("https://shop.example.com/series", "203.0.113.7")
    );
    await proxy(
      searchRequest("https://shop.example.com/search-help", "203.0.113.7")
    );

    expect(mockChargeSearchPage).not.toHaveBeenCalled();
  });

  it("Charge a published page at the search page's path the same way", async () => {
    mockResolvePublishedPageSlugs.mockResolvedValue(new Set(["/search"]));
    const { proxy } = await import("./proxy");

    const response = await proxy(
      searchRequest("https://shop.example.com/search", "203.0.113.7")
    );

    expect(mockChargeSearchPage).toHaveBeenCalledWith("203.0.113.7");
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/page/search`
    );
  });

  it("Charge no request of a host no tenant has", async () => {
    mockResolveTenant.mockResolvedValue(null);
    const { proxy } = await import("./proxy");

    const response = await proxy(
      searchRequest("https://unknown.example.com/search", "203.0.113.7")
    );

    expect(response.status).toBe(404);
    expect(mockChargeSearchPage).not.toHaveBeenCalled();
  });

  it("Answer 500 when the client address cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PUBLIRA_TRUSTED_PROXIES", "0.0.0.0/0");
    const { proxy } = await import("./proxy");

    try {
      const response = await proxy(
        searchRequest("https://shop.example.com/search", "203.0.113.7")
      );

      expect(response.status).toBe(500);
      expect(mockChargeSearchPage).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("web-storefront proxy Google tag gateway", () => {
  const GATEWAY_PATH = "_abcdefghijklmnop";

  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
    mockResolveGoogleTagGateway.mockResolvedValue({
      path: GATEWAY_PATH,
      upstream: { mode: "google", tagId: "GTM-TEST1" },
    });
    mockForwardToGoogleTagGateway.mockResolvedValue(
      new Response("ok", { status: 200 })
    );
  });

  it("Forward the tenant's gateway path with the reader's address", async () => {
    const { proxy } = await import("./proxy");

    const gatewayRequest = request(
      `https://shop.example.com/${GATEWAY_PATH}/g/collect?v=2`
    );

    gatewayRequest.headers.set("x-forwarded-for", "203.0.113.7, 10.0.0.2");

    const response = await proxy(gatewayRequest);

    expect(await response.text()).toBe("ok");
    expect(mockResolveGoogleTagGateway).toHaveBeenCalledWith(TENANT_ID);
    expect(mockForwardToGoogleTagGateway).toHaveBeenCalledWith(
      gatewayRequest,
      expect.objectContaining({ path: GATEWAY_PATH }),
      "203.0.113.7"
    );
    expect(resolvedLocaleCookie(response)).toBeUndefined();
  });

  it("Forward the gateway's loader path with its trailing slash", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(`https://shop.example.com/${GATEWAY_PATH}/?id=GTM-TEST1`)
    );

    expect(response.headers.get("location")).toBeNull();
    expect(mockForwardToGoogleTagGateway).toHaveBeenCalledOnce();
  });

  it("Send any other path with a trailing slash to the path without one", async () => {
    const { proxy } = await import("./proxy");

    const series = await proxy(
      request("https://shop.example.com/en/series/?page=2")
    );

    const slashes = await proxy(request("https://shop.example.com/labels//"));

    expect(series.status).toBe(308);
    expect(series.headers.get("location")).toBe(
      "https://shop.example.com/en/series?page=2"
    );
    expect(slashes.status).toBe(308);
    expect(slashes.headers.get("location")).toBe(
      "https://shop.example.com/labels"
    );
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });

  it("Answer 502 on the gateway path when a setting cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PUBLIRA_TRUSTED_PROXIES", "0.0.0.0/0");
    const { proxy } = await import("./proxy");

    try {
      const response = await proxy(
        request(`https://shop.example.com/${GATEWAY_PATH}/?id=GTM-TEST1`)
      );

      expect(response.status).toBe(502);
      expect(mockForwardToGoogleTagGateway).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("Answer 502 on a gateway-shaped path when the settings read fails unexpectedly", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockResolveGoogleTagGateway.mockRejectedValue(new Error("broken"));
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(`https://shop.example.com/${GATEWAY_PATH}/?id=GTM-TEST1`)
    );

    expect(response.status).toBe(502);
    expect(mockForwardToGoogleTagGateway).not.toHaveBeenCalled();
  });

  it("Send a stale gateway path to the app's routes", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/_qrstuvwxyz234567/?id=GTM-TEST1")
    );

    expect(mockForwardToGoogleTagGateway).not.toHaveBeenCalled();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/_qrstuvwxyz234567`
    );
  });

  it("Send the path to the app's routes for a tenant with no gateway", async () => {
    mockResolveGoogleTagGateway.mockResolvedValue(null);
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(`https://shop.example.com/${GATEWAY_PATH}/?id=GTM-TEST1`)
    );

    expect(mockForwardToGoogleTagGateway).not.toHaveBeenCalled();
    expect(response.headers.get("x-middleware-rewrite")).toContain(
      `/${TENANT_ID}/ja/${GATEWAY_PATH}`
    );
  });

  it("Read no settings for a path that cannot be a gateway", async () => {
    const { proxy } = await import("./proxy");

    await proxy(request("https://shop.example.com/series"));
    await proxy(request(`https://shop.example.com/en/${GATEWAY_PATH}/`));

    expect(mockResolveGoogleTagGateway).not.toHaveBeenCalled();
    expect(mockForwardToGoogleTagGateway).not.toHaveBeenCalled();
  });
});

describe("web-storefront proxy matcher", () => {
  it("Exclude revalidation paths from proxy matcher", async () => {
    const { config } = await import("./proxy");

    expect(doesMiddlewareMatch({ config, url: "/api/v1/revalidate" })).toBe(
      false
    );
    expect(doesMiddlewareMatch({ config, url: "/api/v1/revalidate/" })).toBe(
      false
    );
  });

  it.each([
    "/api/v1/webhook/payment/stripe",
    "/api/v1/webhook/payment/app-store",
    "/api/v1/webhook/payment/google-play",
    "/api/v1/webhook/email/sendgrid",
    "/api/v1/webhook/email/mailgun/json",
  ])("Exclude the webhook %s from proxy matcher", async (url) => {
    const { config } = await import("./proxy");

    expect(doesMiddlewareMatch({ config, url })).toBe(false);
  });

  it("Keep the paths beside the webhooks in proxy matcher", async () => {
    const { config } = await import("./proxy");

    expect(doesMiddlewareMatch({ config, url: "/api/v1/views" })).toBe(true);
    expect(doesMiddlewareMatch({ config, url: "/api/v1/webhooks" })).toBe(true);
  });
});

describe("web-storefront proxy resolved locale cookie", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: getLocales(),
      tenantId: TENANT_ID,
    });
  });

  it("Publish the tenant default on the rewritten document", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/series"));

    const cookie = resolvedLocaleCookie(response);
    expect(cookie).toContain(`${RESOLVED_LOCALE_COOKIE}=en`);
    // The inline `<html lang>` script reads it from `document.cookie`.
    expect(cookie).not.toContain("HttpOnly");
    expect(cookie).toContain("Path=/");
  });

  it("Publish it on the redirects the proxy answers with", async () => {
    const { proxy } = await import("./proxy");

    const canonical = await proxy(
      request("https://shop.example.com/en/series")
    );

    const login = await proxy(request("https://shop.example.com/settings"));

    expect(resolvedLocaleCookie(canonical)).toContain(
      `${RESOLVED_LOCALE_COOKIE}=en`
    );
    expect(resolvedLocaleCookie(login)).toContain(
      `${RESOLVED_LOCALE_COOKIE}=en`
    );
  });

  it("Leave the response alone when the browser already carries the default", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://shop.example.com/series", {
        [RESOLVED_LOCALE_COOKIE]: "en",
      })
    );

    expect(resolvedLocaleCookie(response)).toBeUndefined();
  });

  it("Say nothing about the default on a path outside the locale tree", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(request("https://shop.example.com/theme.css"));

    expect(resolvedLocaleCookie(response)).toBeUndefined();
  });
});
