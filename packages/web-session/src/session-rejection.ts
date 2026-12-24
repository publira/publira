import { resolveAuthSecret, verifySessionRejection } from "./index";

/**
 * Marks a login page visit that a rejected session sent the visitor to, rather
 * than one they navigated to themselves.
 *
 * A page or layout cannot drop the cookie while it renders — `cookies().delete()`
 * needs a Server Function or Route Handler — so the render path marks its
 * redirect and the proxy clears the cookie on the login request that follows.
 * Without that, a session revoked elsewhere (a `credentials_version` bump on
 * another device) still decrypts locally and stays inside its local expiry, so
 * the proxy keeps treating the visitor as signed in, and the screen it lets
 * them through to redirects them straight back to login.
 *
 * `reason` doubles as the flash key the login page displays, and anyone can
 * write it, so it is not what the proxy deletes on: that is the proof beside
 * it, which only this deployment can make for the cookie the browser holds
 * (`proveSessionRejection`). A GET must not end a session that still stands.
 */
export const SESSION_REVOKED_PARAM_NAME = "reason";
export const SESSION_REVOKED_REASON = "session_revoked";
export const SESSION_REJECTION_PROOF_PARAM_NAME = "proof";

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
