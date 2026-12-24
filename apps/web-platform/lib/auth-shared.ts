import { createLoginPaths } from "@publira/utils/login-path";
import { hasActiveSessionCookie } from "@publira/web-session";
import type { SessionAudience } from "@publira/web-session";
import { hostCookieName } from "@publira/web-session/cookie-name";

export const PLATFORM_SESSION_COOKIE_NAME = hostCookieName(
  "publira_web_platform_auth"
);

/** What the session cookie is sealed for: the platform console, no tenant. */
export const PLATFORM_SESSION_AUDIENCE: SessionAudience = {
  purpose: "platform-session",
};

/** Tag the cached cookie read carries, so clearing the cookie invalidates it. */
export const PLATFORM_SESSION_CACHE_TAG = "platform-session-cookie";

export const {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  sanitizeRedirectPath,
} = createLoginPaths({ returnToParamName: "next" });

/**
 * A session cookie is usable only when it decrypts and its local expiry has not
 * elapsed — the same two checks `resolveAccessToken()` makes before it hands the
 * token to an RPC, so the proxy never admits a request the console will reject.
 */
export const hasActivePlatformSessionCookie = (
  value?: string | null
): Promise<boolean> => hasActiveSessionCookie(value, PLATFORM_SESSION_AUDIENCE);
