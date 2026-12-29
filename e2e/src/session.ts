import type { Cookie, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { tenantUrlScheme } from "@publira/cookie-name/tenant-url-scheme";
import type { SessionAudience } from "@publira/web-session";
import { encryptSessionPayload, resolveAuthSecret } from "@publira/web-session";
import { SignJWT } from "jose";

import { quoteSqlLiteral, runSql } from "./db";
import { fillField, statusMessage } from "./forms";

/**
 * Whether the apps write their cookies `Secure`: a production build does when
 * `PUBLIRA_TENANT_URL_SCHEME` is `https` (`secureCookies` in
 * `@publira/cookie-name`), and `next dev` never does. The stack
 * serves plain HTTP and runs the apps with `http`.
 */
const secureCookies =
  process.env.PUBLIRA_E2E_WEB_MODE !== "dev" && tenantUrlScheme() === "https";

/**
 * The name an app gives a cookie that carries a sign-in: `__Host-` in front
 * wherever its cookies are `Secure` (`hostCookieName` in
 * `@publira/cookie-name`).
 */
const signInCookieName = (baseName: string): string =>
  secureCookies ? `__Host-${baseName}` : baseName;

export const HOST_SESSION_COOKIE_NAME = signInCookieName(
  "publira_web_storefront_auth"
);

export const ADMIN_SESSION_COOKIE_NAME = signInCookieName(
  "publira_web_admin_auth"
);

export const PLATFORM_SESSION_COOKIE_NAME = signInCookieName(
  "publira_web_platform_auth"
);

/**
 * A cookie for `addCookies` that the app at `baseUrl` could have written under
 * one of the names above, `Secure` where the apps write it so. Playwright's
 * `url` form writes a cookie `Secure` only on HTTPS, and a browser refuses a
 * `__Host-` cookie without it, so the host and the path are given instead.
 */
export const signInCookie = (
  name: string,
  baseUrl: string,
  value: string
): Cookie => ({
  domain: new URL(baseUrl).hostname,
  expires: -1,
  httpOnly: true,
  path: "/",
  sameSite: "Lax",
  secure: secureCookies,
  name,
  value,
});

/**
 * Sign-in failure copy of the admin and platform consoles. The Host site words
 * the same failure differently, so it has its own constant.
 */
export const LOGIN_FAILED_MESSAGE =
  "The email address or password is incorrect. Check them and try again.";

export const HOST_LOGIN_FAILED_MESSAGE =
  "That email address or password is incorrect. Check them and try again.";

export const SESSION_REVOKED_MESSAGE =
  "Your session has expired. Please sign in again.";

const JWT_ISSUER = "publira";

const textEncoder = new TextEncoder();

const resolveJwtSecret = (): Uint8Array => {
  const secret = process.env.PUBLIRA_AUTH_JWT_SECRET?.trim() ?? "";

  if (textEncoder.encode(secret).length < 32) {
    throw new Error(
      "PUBLIRA_AUTH_JWT_SECRET is required to mint access tokens (set by e2e scripts)"
    );
  }

  return textEncoder.encode(secret);
};

export const sessionCookieValue = (
  cookies: { name: string; value: string }[],
  cookieName: string
): string | undefined =>
  cookies.find((cookie) => cookie.name === cookieName)?.value;

/**
 * The value of the session cookie `cookieName` the page's browser holds,
 * whichever tenant's host set it, or `undefined` when it holds none.
 */
export const currentSession = async (
  page: Page,
  cookieName: string
): Promise<string | undefined> =>
  sessionCookieValue(await page.context().cookies(), cookieName);

export const fillLoginForm = async (
  page: Page,
  credentials: { email: string; password: string }
): Promise<void> => {
  await fillField(page.getByLabel(/Email address/u), credentials.email);
  await fillField(page.getByLabel(/Password/u), credentials.password);
  await page.getByRole("button", { exact: true, name: "Sign in" }).click();
};

/**
 * Open the header's account menu and leave it open. The public site and both
 * consoles label the trigger "Account menu", the consoles followed by the
 * signed-in name.
 *
 * A press that lands before the header is hydrated reaches no listener and
 * opens nothing, which a page that has just navigated — a sign-in's redirect,
 * or a form's redirect back with its message — makes likely. The trigger is
 * pressed again only while it still reports itself closed, so a retry never
 * closes a menu that did open.
 */
export const openAccountMenu = async (page: Page): Promise<void> => {
  const trigger = page.getByRole("button", { name: "Account menu" });
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) !== "true") {
      await trigger.click();
    }

    await expect(trigger).toHaveAttribute("aria-expanded", "true", {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
};

export const expectLoginPage = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL(/\/login/u);
  await expect(
    page.getByRole("button", { exact: true, name: "Sign in" })
  ).toBeVisible();
};

/**
 * Landed on `pathname` at `baseUrl`'s origin. A `/` regex also matches
 * `https://evil.example/`, so open-redirect tests must compare origin.
 */
export const expectSameOriginPath = async (
  page: Page,
  baseUrl: string,
  pathname: string
): Promise<void> => {
  const expectedOrigin = new URL(baseUrl).origin;
  await expect(page).toHaveURL(
    (url) => url.origin === expectedOrigin && url.pathname === pathname
  );
};

export const expectSessionRevokedFlash = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL(/\/login/u);
  await expect(page).toHaveURL(/reason=session_revoked/u);
  await expect(statusMessage(page)).toContainText(SESSION_REVOKED_MESSAGE);
};

/** What the app that reads `cookieName` seals its session for. */
const sessionAudience = (
  cookieName: string,
  tenantId: string | undefined
): SessionAudience => {
  if (cookieName === PLATFORM_SESSION_COOKIE_NAME) {
    return { purpose: "platform-session" };
  }

  let purpose: "admin-session" | "storefront-session";

  if (cookieName === ADMIN_SESSION_COOKIE_NAME) {
    purpose = "admin-session";
  } else if (cookieName === HOST_SESSION_COOKIE_NAME) {
    purpose = "storefront-session";
  } else {
    throw new Error(`no session audience for the cookie ${cookieName}`);
  }

  if (!tenantId) {
    throw new Error(`a ${purpose} cookie needs the tenant it was issued on`);
  }

  return { purpose, tenantId };
};

export const replaceSessionCookie = async (
  page: Page,
  cookieName: string,
  baseUrl: string,
  payload: {
    accessToken: string;
    expiresAt: string;
    tenantId?: string;
  }
): Promise<void> => {
  const value = await encryptSessionPayload(
    { accessToken: payload.accessToken, expiresAt: payload.expiresAt },
    resolveAuthSecret(),
    sessionAudience(cookieName, payload.tenantId)
  );

  await page.context().clearCookies({ name: cookieName });
  await page.context().addCookies([signInCookie(cookieName, baseUrl, value)]);
};

/**
 * A cookie the proxy will reject locally: decrypts, but `expiresAt` is past.
 * The login redirect is a missing-session one, not `reason=session_revoked`.
 */
export const plantExpiredSessionCookie = async (
  page: Page,
  cookieName: string,
  baseUrl: string,
  tenantId?: string
): Promise<void> => {
  await replaceSessionCookie(page, cookieName, baseUrl, {
    accessToken: "expired-local-session",
    expiresAt: Temporal.Now.instant().subtract({ minutes: 5 }).toString(),
    tenantId,
  });
};

/** The claims publira server signs into an access token. */
interface AccessTokenClaims {
  subject: string;
  audience: "admin" | "platform" | "public";
  tenantId?: string;
  role?: string;
  credentialsVersion?: number;
}

const signAccessToken = (
  claims: AccessTokenClaims,
  issuedAt: Temporal.Instant,
  expiresAt: Temporal.Instant
): Promise<string> =>
  new SignJWT({
    cv: claims.credentialsVersion ?? 1,
    role: claims.role ?? "",
    tid: claims.tenantId ?? "",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(JWT_ISSUER)
    .setSubject(claims.subject)
    .setAudience(claims.audience)
    .setIssuedAt(Math.floor(issuedAt.epochMilliseconds / 1000))
    .setExpirationTime(Math.floor(expiresAt.epochMilliseconds / 1000))
    .sign(resolveJwtSecret());

/**
 * An access token publira server accepts for the next hour, for a call the
 * suite makes to the API itself rather than through a signed-in page.
 */
export const mintAccessToken = (claims: AccessTokenClaims): Promise<string> => {
  const now = Temporal.Now.instant();

  return signAccessToken(claims, now, now.add({ hours: 1 }));
};

export const mintExpiredAccessToken = (
  claims: AccessTokenClaims
): Promise<string> => {
  const now = Temporal.Now.instant();

  return signAccessToken(
    claims,
    now.subtract({ hours: 2 }),
    now.subtract({ hours: 1 })
  );
};

/**
 * The session cookie signing in would have left, for a console the spec
 * cannot sign in to: one whose tenant the API is refusing, where the sign-in
 * form is the very thing that is refused.
 */
export const plantSessionCookie = async (
  page: Page,
  cookieName: string,
  baseUrl: string,
  claims: AccessTokenClaims
): Promise<void> => {
  const now = Temporal.Now.instant();
  const expiresAt = now.add({ hours: 1 });
  await replaceSessionCookie(page, cookieName, baseUrl, {
    accessToken: await signAccessToken(claims, now, expiresAt),
    expiresAt: expiresAt.toString(),
    tenantId: claims.tenantId,
  });
};

/**
 * A cookie the proxy still admits (`expiresAt` is future) whose Bearer token
 * the API will reject as expired. The page then redirects with
 * `reason=session_revoked`.
 */
export const plantExpiredAccessTokenCookie = async (
  page: Page,
  cookieName: string,
  baseUrl: string,
  claims: AccessTokenClaims
): Promise<void> => {
  await replaceSessionCookie(page, cookieName, baseUrl, {
    accessToken: await mintExpiredAccessToken(claims),
    expiresAt: Temporal.Now.instant().add({ hours: 1 }).toString(),
    tenantId: claims.tenantId,
  });
};

export const bumpUserCredentialsVersion = (publicId: string): void => {
  runSql(`
    UPDATE users
    SET credentials_version = credentials_version + 1
    WHERE public_id = ${quoteSqlLiteral(publicId)};
  `);
};

export const bumpPlatformUserCredentialsVersion = (email: string): void => {
  runSql(`
    UPDATE platform_users
    SET credentials_version = credentials_version + 1
    WHERE email = ${quoteSqlLiteral(email)};
  `);
};
