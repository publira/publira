import { readHostCookie } from "@publira/cookie-name";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { proveSessionRejection, resolveAuthSecret } from "./index";

/**
 * The proof that the API rejected the session in the cookie this request came
 * with, for the login path the proxy clears that cookie on. `undefined` when
 * the request carries none. Reads the cookie but does not touch it, so it is
 * safe while rendering.
 */
export const readSessionRejectionProof = async (
  cookieName: string
): Promise<string | undefined> => {
  const cookieValue = readHostCookie(await cookies(), cookieName) ?? "";

  return cookieValue
    ? await proveSessionRejection(cookieValue, resolveAuthSecret())
    : undefined;
};

/**
 * Reported by a read that runs inside a `"use cache"` scope, where the redirect
 * cannot be raised: `requiresSignIn` says the API rejected the session, so the
 * caller raises it outside the scope instead of rendering a failure the visitor
 * can do nothing about.
 */
export interface SessionRejectable {
  ok: boolean;
  requiresSignIn?: boolean;
}

export interface SessionReauth<TTarget extends unknown[]> {
  /**
   * Send the visitor to login as a rejected session, so the proxy clears the
   * cookie. Safe to call while rendering — the cookie is not touched here — but
   * not from inside a `"use cache"` scope, which may read neither headers nor
   * raise the redirect.
   */
  redirectToLogin: (...target: TTarget) => Promise<never>;
  /**
   * {@link SessionReauth.redirectToLogin} for reads that reported the rejection
   * as a value. A screen usually awaits several session-scoped reads at once,
   * and any one of them rejecting means the same thing.
   */
  redirectToLoginIfSessionRejected: (
    results: readonly SessionRejectable[],
    ...target: TTarget
  ) => Promise<void>;
  /**
   * Resolve the session for work that must not run without one.
   *
   * A Server Action is its own request, so it authenticates independently of
   * the route that rendered the form it was submitted from.
   */
  requireSession: (...target: TTarget) => Promise<string>;
  /**
   * Run an authenticated call, turning a session the API rejects — or one that
   * is already gone locally — into the re-authentication flow.
   *
   * The token is resolved first because a missing cookie never reaches the API:
   * a `lib/` mutation that finds no token answers "Your session is no longer
   * valid. Please sign in again." as an Action state, which is the form error
   * this flow exists to replace.
   *
   * Of the API's own rejections only `isUnauthenticatedError` qualifies.
   * Everything else — a wrong password, a validation failure, an outage —
   * propagates unchanged, so a business error is never mistaken for a lost
   * session.
   */
  withSessionReauth: <TResult>(
    run: () => Promise<TResult>,
    ...target: TTarget
  ) => Promise<TResult>;
}

/**
 * One app's re-authentication flow.
 *
 * `target` is what the app needs to build the login path of a rejected session,
 * and every function takes it last: nothing in a console, which reads the
 * return path from the request, and the locale, the return path, and the tenant
 * in the storefront.
 */
export const createSessionReauth = <TTarget extends unknown[] = []>({
  buildRejectedLoginPath,
  isUnauthenticatedError,
  resolveAccessToken,
}: {
  buildRejectedLoginPath: (...target: TTarget) => Promise<string>;
  isUnauthenticatedError: (cause: unknown) => boolean;
  /** The access token in the session cookie, or `""` without a session. */
  resolveAccessToken: () => Promise<string>;
}): SessionReauth<TTarget> => {
  const redirectToLogin = async (...target: TTarget): Promise<never> =>
    redirect(await buildRejectedLoginPath(...target));

  const requireSession = async (...target: TTarget): Promise<string> =>
    (await resolveAccessToken()) || (await redirectToLogin(...target));

  return {
    redirectToLogin,
    requireSession,
    redirectToLoginIfSessionRejected: async (results, ...target) => {
      if (results.some((result) => result.requiresSignIn)) {
        await redirectToLogin(...target);
      }
    },
    withSessionReauth: async (run, ...target) => {
      await requireSession(...target);

      try {
        return await run();
      } catch (error) {
        if (isUnauthenticatedError(error)) {
          return await redirectToLogin(...target);
        }

        throw error;
      }
    },
  };
};
