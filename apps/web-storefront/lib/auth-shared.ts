import { hostCookieName } from "@publira/cookie-name";
import type { Locale } from "@publira/i18n";
import { createLoginPaths } from "@publira/utils/login-path";
import type { LoginPathOptions } from "@publira/utils/login-path";
import { hasActiveSessionCookie } from "@publira/web-session";
import type { SessionAudience } from "@publira/web-session";

import { splitLocalePathname, withLocalePrefix } from "./locale-path";

export const PUBLIC_SESSION_COOKIE_NAME = hostCookieName(
  "publira_web_storefront_auth"
);

/**
 * What the session cookie is sealed for: this site, on the tenant `tenantId`.
 * Reading it back, `tenantId` is always the tenant the request's host resolves
 * to, so a session issued on one tenant's site is no session on another's.
 */
export const publicSessionAudience = (tenantId: string): SessionAudience => ({
  purpose: "storefront-session",
  tenantId,
});

const PUBLIC_SESSION_CACHE_TAG_PREFIX = "public-session-cookie";

export const getPublicSessionCacheTag = (cookieName: string): string =>
  `${PUBLIC_SESSION_CACHE_TAG_PREFIX}-${cookieName}`;

/**
 * A return destination is kept as a **locale-less** in-app path.
 *
 * `returnTo` travels through URLs and form fields that a reader can edit, and
 * the locale it should come back in is decided by whoever performs the
 * redirect — the login page is served under a locale, so pinning one into the
 * stored path would let `/en/login?returnTo=/ja/my` throw the reader back into
 * the other language. Dropping the locale segment also means the check for
 * `/login` still sees it when the submitted value was `/ja/login`, so the
 * re-authentication loop stays closed.
 */
const loginPaths = createLoginPaths({
  returnToParamName: "returnTo",
  toBarePathname: (pathname) => splitLocalePathname(pathname).pathname,
});

export const { sanitizeRedirectPath } = loginPaths;

export const buildLoginPath = (
  locale: Locale,
  defaultLocale: Locale,
  returnTo: string | null | undefined,
  options?: Omit<LoginPathOptions, "loginPathname">
): string =>
  loginPaths.buildLoginPath(returnTo, {
    ...options,
    loginPathname: withLocalePrefix(locale, defaultLocale, "/login"),
  });

/**
 * The sign-in link that brings the reader back to `returnTo`. It is
 * locale-less because `<LocaleLink>` adds the prefix, from a read that keeps
 * the link standing while the tenant cannot be read.
 */
export const loginHref = (returnTo: string): string =>
  loginPaths.buildLoginPath(returnTo);

/**
 * A link from one sign-in screen to another that carries `returnTo` along.
 * The home page is where a sign-in ends without one, so it is left out.
 */
export const withReturnTo = (pathname: string, returnTo: string): string => {
  const path = sanitizeRedirectPath(returnTo);

  return path === "/"
    ? pathname
    : `${pathname}?${new URLSearchParams({ returnTo: path }).toString()}`;
};

/**
 * A session cookie is valid only when it decrypts as this site's session
 * issued on `tenantId`, the tenant the host resolves to, and its local expiry
 * has not elapsed. The proxy uses this before allowing a protected route or
 * bouncing a stale cookie away from `/login`.
 */
export const hasActivePublicSessionCookie = (
  value: string | null | undefined,
  tenantId: string
): Promise<boolean> =>
  hasActiveSessionCookie(value, publicSessionAudience(tenantId));

/**
 * The `/{locale}/login` URL a proxy redirect goes to, carrying the path the
 * reader was denied as a locale-less `returnTo`.
 */
export const buildLoginUrl = (
  requestUrl: URL,
  locale: Locale,
  defaultLocale: Locale
): URL =>
  loginPaths.buildLoginUrl(
    requestUrl,
    withLocalePrefix(locale, defaultLocale, "/login")
  );
