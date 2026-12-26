import type { Locale } from "@publira/i18n";
import { sharedMessage } from "@publira/i18n/catalog";
import {
  getClientAddress,
  getClientRateKey,
} from "@publira/utils/client-address";
import { isHealthProbePath } from "@publira/utils/health";
import { getTenantDomainCandidates } from "@publira/utils/request-host";
import { applyResolvedLocaleCookie } from "@publira/utils/resolved-locale";
import { applyStrictTransportSecurity } from "@publira/utils/strict-transport-security";
import {
  suspendedTenantLocale,
  suspendedTenantResponse,
} from "@publira/utils/suspended-tenant";
import {
  hostCookieDeletion,
  readHostCookie,
} from "@publira/web-session/cookie-name";
import { isSessionRevokedRedirect } from "@publira/web-session/session-rejection";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { apiClient } from "./lib/api-client";
import {
  buildLoginUrl,
  hasActivePublicSessionCookie,
  PUBLIC_SESSION_COOKIE_NAME,
} from "./lib/auth-shared";
import { storefrontContentSecurityPolicy } from "./lib/content-security-policy";
import {
  createGoogleTagRoutingResolver,
  gatewayPathSegmentOf,
} from "./lib/google-tag-gateway";
import { forwardToGoogleTagGateway } from "./lib/google-tag-gateway-proxy";
import { loadsGoogleTagOn } from "./lib/google-tag-scripts";
import {
  isLocaleExemptPathname,
  splitLocalePathname,
  withLocalePrefix,
} from "./lib/locale-path";
import {
  buildTenantRewritePathname,
  getPublishedPageSlugFromPathname,
} from "./lib/published-page-path";
import { createPublishedPageSlugResolver } from "./lib/published-page-slugs";
import {
  GUEST_ONLY_PATHS,
  MEMBER_PATH_PREFIXES,
  SESSIONLESS_MEMBER_PATHS,
} from "./lib/reader-paths";
import { createSearchPageLimiter } from "./lib/search-page-rate-limit";
import {
  createTenantResolver,
  SUSPENDED_TENANT,
} from "./lib/tenant-resolution";
import type { ResolvedTenant } from "./lib/tenant-resolution";

const resolveTenantByDomain = createTenantResolver(apiClient);
const resolvePublishedPageSlugs = createPublishedPageSlugResolver(apiClient);

const { resolveGateway, resolveScriptPolicy } =
  createGoogleTagRoutingResolver(apiClient);

const chargeSearchPage = createSearchPageLimiter();

/** The search page's path once the locale prefix is gone. */
const SEARCH_PAGE_PATH = "/search";

const GUEST_ONLY_PATH_SET: ReadonlySet<string> = new Set(GUEST_ONLY_PATHS);

const SESSIONLESS_MEMBER_PATH_SET: ReadonlySet<string> = new Set(
  SESSIONLESS_MEMBER_PATHS
);

const isMemberPath = (pathname: string): boolean =>
  !SESSIONLESS_MEMBER_PATH_SET.has(pathname) &&
  MEMBER_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

const redirectToLogin = (
  request: NextRequest,
  locale: Locale,
  defaultLocale: Locale,
  clearSession = false
) => {
  const response = NextResponse.redirect(
    buildLoginUrl(request.nextUrl, locale, defaultLocale)
  );

  if (clearSession) {
    response.cookies.delete(hostCookieDeletion(PUBLIC_SESSION_COOKIE_NAME));
  }

  return response;
};

/** Whether the request is the redirect that proves its own cookie rejected. */
const provesRejectedSession = async (
  request: NextRequest,
  sessionCookie: string | undefined
): Promise<boolean> =>
  sessionCookie?.trim()
    ? await isSessionRevokedRedirect(request.nextUrl, sessionCookie)
    : false;

const serviceUnavailableResponse = () =>
  new NextResponse("Service Unavailable", {
    headers: { "Retry-After": "30" },
    status: 503,
  });

/**
 * Send the reader to another path on this host, keeping the query.
 *
 * The status says how long the answer holds: 307 for a redirect that follows a
 * setting, 308 for a URL that moved and is not coming back.
 */
const redirectToPathname = (
  request: NextRequest,
  pathname: string,
  status: 307 | 308 = 307
): NextResponse => {
  const url = request.nextUrl.clone();
  url.pathname = pathname;

  return NextResponse.redirect(url, status);
};

/**
 * The path without its trailing slashes, or `null` for one that has none, or
 * for a Google tag gateway path, which is loaded with its slash. It stands in
 * for the redirect Next.js makes itself unless `skipTrailingSlashRedirect` is
 * set, which `next.config.ts` sets for the gateway's sake.
 */
const withoutTrailingSlash = (pathname: string): string | null => {
  if (
    pathname === "/" ||
    !pathname.endsWith("/") ||
    gatewayPathSegmentOf(pathname)
  ) {
    return null;
  }

  let end = pathname.length;

  while (end > 1 && pathname[end - 1] === "/") {
    end -= 1;
  }

  return pathname.slice(0, end);
};

/**
 * What answers a request before any tenant is resolved: a health probe, which
 * must not depend on tenant resolution or backend availability, and a path
 * with a trailing slash. `null` for every other request.
 */
const answerBeforeTenant = (request: NextRequest): NextResponse | null => {
  const { pathname } = request.nextUrl;

  if (isHealthProbePath(pathname)) {
    return NextResponse.next();
  }

  const slashless = withoutTrailingSlash(pathname);

  return slashless ? redirectToPathname(request, slashless, 308) : null;
};

/**
 * The `/creators` path a retired `/authors` URL now names, or `null` for a path
 * that never moved. The storefront's own links point at `/creators` directly,
 * so this only serves bookmarks and inbound links from before the move.
 */
const movedPublicPathname = (pathname: string): string | null => {
  if (pathname === "/authors") {
    return "/creators";
  }

  return pathname.startsWith("/authors/")
    ? `/creators/${pathname.slice("/authors/".length)}`
    : null;
};

/** The permanent redirect for a retired path, or `null` for a path that never moved. */
const redirectMovedPathname = (
  request: NextRequest,
  requestedLocale: Locale | null,
  pathname: string
): NextResponse | null => {
  const movedPathname = movedPublicPathname(pathname);

  if (!movedPathname) {
    return null;
  }

  return redirectToPathname(
    request,
    requestedLocale ? `/${requestedLocale}${movedPathname}` : movedPathname,
    308
  );
};

/**
 * What every path of a suspended tenant's site answers: the page saying the
 * site is unavailable, as a `503` a crawler takes for an absence that ends.
 *
 * It names the site's state and nothing else, since a reader has nothing to do
 * about a suspension but come back. The machine-facing paths answer the same
 * way: a crawler reads a `503` on `robots.txt` as "not now" rather than
 * "nothing here". The webhooks, which the proxy does not run on, answer a
 * `503` of their own, which their senders retry on their own schedule.
 */
const suspendedSiteResponse = (
  request: NextRequest,
  pathLocale: Locale | null
): NextResponse => {
  const locale = suspendedTenantLocale(request, pathLocale);

  return suspendedTenantResponse({
    locale,
    description: sharedMessage(
      "storefront.errors.suspended_description",
      locale
    ),
    title: sharedMessage("storefront.errors.suspended_title", locale),
  });
};

/**
 * The tenant this host resolves to, or the response that says why not.
 *
 * `pathLocale` is the locale the URL names, which is the language a suspended
 * tenant's page is written in when there is one.
 */
const resolveTenant = async (
  request: NextRequest,
  pathLocale: Locale | null
): Promise<ResolvedTenant | { response: NextResponse }> => {
  let tenant: ResolvedTenant | typeof SUSPENDED_TENANT | null;

  try {
    tenant = await resolveTenantByDomain(
      getTenantDomainCandidates(request.headers)
    );
  } catch {
    return { response: serviceUnavailableResponse() };
  }

  if (!tenant) {
    return { response: new NextResponse("Not Found", { status: 404 }) };
  }

  if (tenant === SUSPENDED_TENANT) {
    return { response: suspendedSiteResponse(request, pathLocale) };
  }

  return tenant;
};

/**
 * Whether the URL names a locale prefix the unprefixed URL stands for. Only a
 * locale the tenant offers other than its default keeps its prefix: one naming
 * the default is redundant, and one naming a locale the tenant does not offer
 * lands on the default as well, so an old bookmark or a search result in a
 * language switched off still opens the page.
 */
const isDroppedPrefix = (
  locale: Locale | null,
  tenant: ResolvedTenant
): boolean =>
  locale !== null &&
  (locale === tenant.defaultLocale ||
    !tenant.supportedLocales.includes(locale));

/**
 * The answer of the tenant's Google tag gateway when the request is on its
 * current path, or `null` for any other path, which the site serves: a path
 * the tenant has since regenerated, or one of a tenant that left the gateway
 * mode, gets the site's 404. None of the site's cookies is forwarded, and none is
 * set on the way back. A settings read that fails in a way the client cannot
 * classify, and a setting the gateway cannot read, such as a malformed
 * `PUBLIRA_TRUSTED_PROXIES`, answer `502` rather than throwing out of the
 * proxy.
 */
const forwardGoogleTagGatewayPath = async (
  request: NextRequest,
  tenantId: string
): Promise<NextResponse | null> => {
  const gatewayPathSegment = gatewayPathSegmentOf(request.nextUrl.pathname);

  if (!gatewayPathSegment) {
    return null;
  }

  try {
    const gateway = await resolveGateway(tenantId);

    if (gateway?.path !== gatewayPathSegment) {
      return null;
    }

    const response = await forwardToGoogleTagGateway(
      request,
      gateway,
      getClientAddress(request.headers)
    );

    // The gateway may serve Google's service worker, which loads its own
    // dependencies. Storefront documents still apply their own script policy.
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");

    return response;
  } catch (error) {
    // A failure the gateway cannot recover from fails its path alone.
    console.error("[web-storefront] google tag gateway failed", error);

    return new NextResponse("Bad Gateway", { status: 502 });
  }
};

/**
 * The `429` for a client past the search page's allowance, or `null` for one
 * within it. The page runs the catalog search from this process, where
 * `publira server` cannot tell one reader from another, so it is limited here.
 * Every request for the path is counted, the way the edge counts them,
 * whatever its query and whether or not a published page has taken it. A client is the reader's address as the forwarded
 * headers name it, or the IPv6 `/64` holding it; a request naming none, which the peer address the app
 * appends to every request rules out, is counted as one client with every
 * other such request. A setting the address cannot be read with, such as a
 * malformed `PUBLIRA_TRUSTED_PROXIES`, answers `500` rather than throwing out
 * of the proxy.
 */
const refuseSearchPageOverLimit = async (
  request: NextRequest
): Promise<NextResponse | null> => {
  let client: string;

  try {
    client = getClientRateKey(request.headers) ?? "";
  } catch (error) {
    console.error("[web-storefront] cannot resolve the client address", error);

    return new NextResponse("Internal Server Error", { status: 500 });
  }

  const decision = await chargeSearchPage(client);

  if (decision.allowed) {
    return null;
  }

  return new NextResponse("Too Many Requests", {
    headers: { "Retry-After": String(decision.retryAfterSeconds) },
    status: 429,
  });
};

/**
 * {@link resolveTenant}, with the Google tag gateway's answer in place of the
 * tenant on its path, and the refusal of a client past the search page's
 * allowance on that one: both answer before anything that reads or clears the
 * reader's session.
 */
const resolveSiteTenant = async (
  request: NextRequest,
  pathLocale: Locale | null,
  publicPath: string
): Promise<ResolvedTenant | { response: NextResponse }> => {
  const tenant = await resolveTenant(request, pathLocale);

  if ("response" in tenant) {
    return tenant;
  }

  const response =
    publicPath === SEARCH_PAGE_PATH
      ? await refuseSearchPageOverLimit(request)
      : await forwardGoogleTagGatewayPath(request, tenant.tenantId);

  return response ? { response } : tenant;
};

/**
 * The path with every `%` escaped when one of its escape sequences is
 * malformed, and the path as it is otherwise. Next.js answers `500` when it
 * cannot decode the segment of a dynamic route; escaped, the route receives
 * the segment as the reader typed it, and finds nothing under it.
 */
const decodablePathname = (pathname: string): string => {
  try {
    decodeURIComponent(pathname);

    return pathname;
  } catch {
    return pathname.replaceAll("%", "%25");
  }
};

const rewriteTo = (request: NextRequest, pathname: string): NextResponse => {
  const url = request.nextUrl.clone();
  url.pathname = decodablePathname(pathname);

  return NextResponse.rewrite(url);
};

const applyStorefrontScriptPolicy = async (
  request: NextRequest,
  response: NextResponse,
  tenantId: string,
  pathname: string
): Promise<NextResponse> => {
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    request.headers.get("rsc") === "1"
  ) {
    return response;
  }

  try {
    const { enforceScriptCsp, serverContainerOrigin } =
      await resolveScriptPolicy(tenantId);

    if (enforceScriptCsp) {
      response.headers.set(
        "Content-Security-Policy",
        storefrontContentSecurityPolicy(
          loadsGoogleTagOn(pathname) ? serverContainerOrigin : undefined
        )
      );
    }
  } catch (error) {
    console.warn(
      "[web-storefront] cannot resolve the analytics script policy",
      error
    );

    response.headers.set(
      "Content-Security-Policy",
      storefrontContentSecurityPolicy()
    );
  }

  return response;
};

const routeRequest = async (request: NextRequest): Promise<NextResponse> => {
  const { pathname } = request.nextUrl;

  const answered = answerBeforeTenant(request);

  if (answered) {
    return answered;
  }

  // `/theme.css` and the Route Handlers answer machines rather than readers,
  // and Route Handlers cannot read `next/root-params`, so they are rewritten
  // onto the tenant alone and never gain a locale segment.
  if (isLocaleExemptPathname(pathname)) {
    const tenant = await resolveTenant(request, null);

    if ("response" in tenant) {
      return tenant.response;
    }

    return rewriteTo(request, `/${tenant.tenantId}${pathname}`);
  }

  const { locale: requestedLocale, pathname: publicPath } =
    splitLocalePathname(pathname);

  const tenant = await resolveSiteTenant(request, requestedLocale, publicPath);

  if ("response" in tenant) {
    return tenant.response;
  }

  /**
   * Leave the default this request was routed by on the response. The document
   * the App Router returns names no language of its own — the root layout
   * reads nothing, so `<html lang>` is written by the inline script — and on
   * the unprefixed URL that serves this default, the path does not name it
   * either. `app/[tenant_id]/[locale]/error.tsx` resolves its copy from the
   * same cookie, for a render that happens because the tenant read failed.
   */
  const withResolvedLocale = (response: NextResponse) =>
    applyResolvedLocaleCookie(request, response, tenant.defaultLocale);

  // A published page is served at its slug in place of the redirects and
  // session rules below; the admin API keeps the paths they must hold.
  const publishedSlugs = await resolvePublishedPageSlugs(tenant.tenantId);

  const isPublishedPagePath =
    getPublishedPageSlugFromPathname(publicPath, publishedSlugs) !== null;

  // `/authors` moved to `/creators`, so it answers permanently — unlike the
  // locale prefix below, which follows a tenant setting that can change. It is
  // decided first so what a browser caches forever names the path alone: the
  // prefix the reader asked for rides along, and whether that prefix is
  // redundant stays the temporary redirect's decision.
  const movedResponse = isPublishedPagePath
    ? null
    : redirectMovedPathname(request, requestedLocale, publicPath);

  if (movedResponse) {
    return withResolvedLocale(movedResponse);
  }

  // Preserve the path and query while dropping a prefix the unprefixed URL
  // stands for.
  if (isDroppedPrefix(requestedLocale, tenant)) {
    return withResolvedLocale(redirectToPathname(request, publicPath));
  }

  // A prefix-less public path is served as the tenant's default locale, which
  // keeps the reader on the canonical URL while the App Router receives its
  // required `[locale]` segment.
  const locale = requestedLocale ?? tenant.defaultLocale;

  const rewritePathname = buildTenantRewritePathname(
    tenant.tenantId,
    locale,
    publicPath,
    publishedSlugs
  );

  if (isPublishedPagePath) {
    return applyStorefrontScriptPolicy(
      request,
      withResolvedLocale(rewriteTo(request, rewritePathname)),
      tenant.tenantId,
      publicPath
    );
  }

  const sessionCookie = readHostCookie(
    request.cookies,
    PUBLIC_SESSION_COOKIE_NAME
  );

  const hasStoredSessionCookie = Boolean(sessionCookie?.trim());

  const hasSessionCookie = await hasActivePublicSessionCookie(
    sessionCookie,
    tenant.tenantId
  );

  const isGuestOnlyPath = GUEST_ONLY_PATH_SET.has(publicPath);

  // The API rejected this session while a page was rendering, where the cookie
  // cannot be touched. Clearing it here is what stops the guest-only rule below
  // from bouncing the reader back to the route that just rejected them. Only a
  // redirect that proves the rejection of this very cookie counts: a link to
  // the login page from anywhere must not end a session that still stands.
  const isRejectedSession =
    isGuestOnlyPath && (await provesRejectedSession(request, sessionCookie));

  if (hasSessionCookie && isGuestOnlyPath && !isRejectedSession) {
    return withResolvedLocale(
      NextResponse.redirect(
        new URL(
          withLocalePrefix(locale, tenant.defaultLocale, "/my"),
          request.url
        )
      )
    );
  }

  if (!hasSessionCookie && isMemberPath(publicPath)) {
    return withResolvedLocale(
      redirectToLogin(
        request,
        locale,
        tenant.defaultLocale,
        hasStoredSessionCookie
      )
    );
  }

  const response = rewriteTo(request, rewritePathname);

  if (isRejectedSession) {
    response.cookies.delete(hostCookieDeletion(PUBLIC_SESSION_COOKIE_NAME));
  }

  return applyStorefrontScriptPolicy(
    request,
    withResolvedLocale(response),
    tenant.tenantId,
    publicPath
  );
};

export const proxy = async (request: NextRequest) =>
  applyStrictTransportSecurity(request, await routeRequest(request));

export const config = {
  // The webhooks are left out because Next.js copies the body of every request
  // the proxy sees, up to `proxyClientMaxBodySize`, before the route reads any
  // of it; they resolve the tenant themselves (`resolveWebhookTenantId`).
  matcher: [
    "/((?!api/v1/revalidate(?:/|$)|api/v1/webhook(?:/|$)|_next/static|_next/image|favicon.ico).*)",
  ],
};
