import { createLoginPaths } from "@publira/utils/login-path";
import { hasActiveSessionCookie } from "@publira/web-session";
import type { SessionAudience } from "@publira/web-session";
import { hostCookieName } from "@publira/web-session/cookie-name";

export const ADMIN_SESSION_COOKIE_NAME = hostCookieName(
  "publira_web_admin_auth"
);

/**
 * What the session cookie is sealed for: this console, on the tenant
 * `tenantId`. Reading it back, `tenantId` is always the tenant the request's
 * host resolves to, so a session issued on one tenant's console is no session
 * on another's.
 */
export const adminSessionAudience = (tenantId: string): SessionAudience => ({
  purpose: "admin-session",
  tenantId,
});

/** Tag the cached cookie read carries, so clearing the cookie invalidates it. */
export const ADMIN_SESSION_CACHE_TAG = "admin-session-cookie";

export const {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  sanitizeRedirectPath,
} = createLoginPaths({ returnToParamName: "next" });

/**
 * A session cookie is usable only when it decrypts as this console's session
 * issued on `tenantId`, the tenant the host resolves to, and its local expiry
 * has not elapsed — the same checks `getAccessToken()` makes before it hands
 * the token to an RPC, so the proxy never admits a request the console will
 * reject.
 */
export const hasActiveAdminSessionCookie = (
  value: string | null | undefined,
  tenantId: string
): Promise<boolean> =>
  hasActiveSessionCookie(value, adminSessionAudience(tenantId));
