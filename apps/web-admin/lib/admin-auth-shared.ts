import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { isSameOriginPath } from "@publira/utils";
import type { SessionAudience } from "@publira/web-session";
import {
  decryptSessionPayload,
  isSessionExpired,
  resolveAuthSecret,
  verifySessionRejection,
} from "@publira/web-session";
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

/** The query parameter the console has always used to carry the return path. */
export const RETURN_TO_PARAM_NAME = "next";

/**
 * Request header `proxy.ts` writes the sanitized return path into.
 *
 * A layout, a page section, and a Server Action all need the same answer to
 * "where should login send them back to?", and none of them can read the URL
 * they are serving: `next/root-params` carries the tenant, not the path. The
 * proxy is the one place that sees it on every request, protected route and
 * Server Action POST alike, so it writes the path once and everything
 * downstream reads it instead of hard-coding a route it happens to sit on.
 *
 * That also keeps the query string, which a hard-coded constant loses — the
 * cursor token and the filters an operator was looking at survive the round
 * trip through login.
 */
export const RETURN_TO_HEADER_NAME = "x-publira-return-to";

export const sanitizeRedirectPath = (
  path: string | null | undefined
): string => {
  if (!path || !isSameOriginPath(path) || path.startsWith("/login")) {
    return "/";
  }

  return path;
};

/**
 * Marks a `/login` visit that a rejected session sent the operator to, rather
 * than one they navigated to themselves.
 *
 * A page or layout cannot drop the cookie while it renders — `cookies().delete()`
 * needs a Server Function or Route Handler — so the render path marks its
 * redirect and the proxy clears the cookie on the `/login` request that follows.
 * Without that, a session revoked elsewhere (a `credentials_version` bump on
 * another device) still decrypts locally and stays inside its local expiry, so
 * the proxy keeps waving the operator through to a console that redirects them
 * straight back here.
 *
 * `reason` doubles as the flash key the re-authentication flow displays, and
 * anyone can write it, so it is not what the proxy deletes on: that is the
 * proof beside it, which only this deployment can make for the cookie the
 * browser holds (`proveSessionRejection` in `@publira/web-session`). A GET must
 * not end a session that still stands.
 */
export const SESSION_REVOKED_PARAM_NAME = "reason";
export const SESSION_REVOKED_REASON = "session_revoked";
export const SESSION_REJECTION_PROOF_PARAM_NAME = "proof";

/** `/login` path with a sanitized return path, for use while rendering. */
export const buildLoginPath = (
  returnTo: string | null | undefined,
  options?: { revoked?: boolean; sessionRejectionProof?: string }
): string => {
  const params = new URLSearchParams({
    [RETURN_TO_PARAM_NAME]: sanitizeRedirectPath(returnTo),
  });

  if (options?.revoked) {
    params.set(SESSION_REVOKED_PARAM_NAME, SESSION_REVOKED_REASON);
  }

  if (options?.revoked && options.sessionRejectionProof) {
    params.set(
      SESSION_REJECTION_PROOF_PARAM_NAME,
      options.sessionRejectionProof
    );
  }

  return `/login?${params.toString()}`;
};

/**
 * Whether this request is the redirect a rejected session produced for the
 * cookie it carries, `cookieValue`.
 */
export const isSessionRevokedRedirect = async (
  requestUrl: URL,
  cookieValue: string
): Promise<boolean> => {
  if (
    requestUrl.searchParams.get(SESSION_REVOKED_PARAM_NAME) !==
    SESSION_REVOKED_REASON
  ) {
    return false;
  }

  return await verifySessionRejection(
    requestUrl.searchParams.get(SESSION_REJECTION_PROOF_PARAM_NAME) ?? "",
    cookieValue,
    resolveAuthSecret()
  );
};

/** A rejected Bearer token always follows the re-authentication flow. */
export const isUnauthenticatedError = (cause: unknown): boolean =>
  isUnauthenticatedRpcError(cause);

/**
 * Let a rejected session leave a `lib/` mutation as a throw.
 *
 * Call it first in a `catch` that turns errors into an Action state message:
 * "Your session is no longer valid. Please sign in again." next to a form
 * control is a dead end, because the operator has no way to act on it from
 * there. The Server Action's `withAdminSessionReauth()` turns the throw into
 * the login redirect instead. Every other code stays a message — a wrong
 * password or a rejected field must never log the operator out.
 */
export const rethrowUnauthenticatedRpcError = (cause: unknown): void => {
  if (isUnauthenticatedRpcError(cause)) {
    throw cause;
  }
};

/**
 * A session cookie is usable only when it decrypts as this console's session
 * issued on `tenantId`, the tenant the host resolves to, and its local expiry
 * has not elapsed — the same checks `getAccessToken()` makes before it hands
 * the token to an RPC, so the proxy never admits a request the console will
 * reject.
 */
export const hasActiveAdminSessionCookie = async (
  value: string | null | undefined,
  tenantId: string
): Promise<boolean> => {
  const raw = value?.trim();

  if (!raw) {
    return false;
  }

  const payload = await decryptSessionPayload(
    raw,
    resolveAuthSecret(),
    adminSessionAudience(tenantId)
  );

  return payload !== null && !isSessionExpired(payload.expiresAt);
};

/** The path a request should come back to once the operator has signed in. */
export const buildReturnToPath = (requestUrl: URL): string =>
  sanitizeRedirectPath(`${requestUrl.pathname}${requestUrl.search}`);

export const buildLoginUrl = (requestUrl: URL): URL => {
  const loginUrl = new URL("/login", requestUrl);
  loginUrl.searchParams.set(
    RETURN_TO_PARAM_NAME,
    buildReturnToPath(requestUrl)
  );

  return loginUrl;
};
