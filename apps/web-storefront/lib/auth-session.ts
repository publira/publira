import {
  isLegalPageAgreementRequiredRpcError,
  isUnauthenticatedRpcError,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { hostCookieDeletion } from "@publira/web-session/cookie-name";
import {
  createSessionReauth,
  readSessionRejectionProof,
} from "@publira/web-session/session-reauth";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  buildLoginPath,
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
} from "./auth-shared";
import {
  LEGAL_PAGE_AGREEMENT_PATH,
  legalPageAgreementHref,
} from "./legal-page-agreement-path";
import { withLocalePrefix } from "./locale-path";
import { resolveAccessToken } from "./session";
import { getTenantDefaultLocale } from "./tenant";

/**
 * Drop the local session cookie.
 *
 * **Server Actions only.** `cookies().delete()` needs a response whose headers
 * are still open, and `updateTag()` is rejected outside an Action, so this
 * cannot run while a page or layout renders. The re-authentication helpers
 * below therefore never call it — a rejected session is cleared by the proxy on
 * the `/login` request that follows the redirect.
 */
export const clearPublicSessionCookie = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(hostCookieDeletion(PUBLIC_SESSION_COOKIE_NAME));

  updateTag(getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME));
};

/**
 * The login path for a session the API rejected: flagged for the flash, and
 * carrying the proof that lets the proxy clear the cookie this request came
 * with. Reads the cookie but does not touch it, so it is safe while rendering.
 */
export const buildRejectedSessionLoginPath = async (
  locale: Locale,
  defaultLocale: Locale,
  returnTo: string | null | undefined
): Promise<string> =>
  buildLoginPath(locale, defaultLocale, returnTo, {
    revoked: true,
    sessionRejectionProof: await readSessionRejectionProof(
      PUBLIC_SESSION_COOKIE_NAME
    ),
  });

/**
 * The target is explicit rather than read from `next/root-params`, because half
 * the callers are Server Actions, where root params are unavailable. A Server
 * Component passes `await getLocale()` and `await getTenantId()`; an Action
 * takes them from the form fields bound by the component that rendered it.
 */
const sessionReauth = createSessionReauth({
  buildRejectedLoginPath: async (
    locale: Locale,
    returnTo: string | null | undefined,
    tenantId: string
  ) =>
    await buildRejectedSessionLoginPath(
      locale,
      await getTenantDefaultLocale(tenantId),
      returnTo
    ),
  isUnauthenticatedError: isUnauthenticatedRpcError,
  resolveAccessToken,
});

export const { redirectToLogin, requireSession: requirePublicSession } =
  sessionReauth;

/**
 * Send the reader to agree to the tenant's terms of service or privacy policy,
 * coming back to `returnTo` once they do. Safe to call while rendering, and
 * takes `locale` explicitly for the same reason {@link redirectToLogin} does.
 */
export const redirectToLegalPageAgreement = async (
  locale: Locale,
  returnTo: string | null | undefined,
  tenantId: string
): Promise<never> => {
  const defaultLocale = await getTenantDefaultLocale(tenantId);

  return redirect(
    legalPageAgreementHref(
      withLocalePrefix(locale, defaultLocale, LEGAL_PAGE_AGREEMENT_PATH),
      sanitizeRedirectPath(returnTo)
    )
  );
};

/**
 * Run an authenticated call, turning a missing session or the API's rejection
 * of one into the re-authentication flow, and its refusal of a reader who owes
 * an agreement to the tenant's terms into the screen that asks for it.
 *
 * Everything else — a wrong password, a validation failure, an outage —
 * propagates unchanged, so a business error is never mistaken for a lost
 * session.
 */
export const withPublicSessionReauth = <T>(
  locale: Locale,
  returnTo: string,
  run: () => Promise<T>,
  tenantId: string
): Promise<T> =>
  sessionReauth.withSessionReauth(
    async () => {
      try {
        return await run();
      } catch (error) {
        if (isLegalPageAgreementRequiredRpcError(error)) {
          return await redirectToLegalPageAgreement(locale, returnTo, tenantId);
        }

        throw error;
      }
    },
    locale,
    returnTo,
    tenantId
  );
