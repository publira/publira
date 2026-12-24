import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { RETURN_TO_HEADER_NAME } from "@publira/utils/login-path";
import { hostCookieDeletion } from "@publira/web-session/cookie-name";
import {
  createSessionReauth,
  readSessionRejectionProof,
} from "@publira/web-session/session-reauth";
import type { SessionRejectable } from "@publira/web-session/session-reauth";
import { updateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { getPlatformCurrentOperator } from "./auth";
import type { PlatformCurrentOperator } from "./auth";
import {
  buildLoginPath,
  PLATFORM_SESSION_CACHE_TAG,
  PLATFORM_SESSION_COOKIE_NAME,
} from "./auth-shared";
import { resolveAccessToken } from "./session";
import { clearStepUpCookie } from "./step-up";

/**
 * Drop the local session cookie, and the step-up token earned on it.
 *
 * **Server Actions only.** `cookies().delete()` needs a response whose headers
 * are still open, and `updateTag()` is rejected outside an Action, so this
 * cannot run while a page or layout renders. The re-authentication helpers below
 * therefore never call it — a rejected session is cleared by the proxy on the
 * `/login` request that follows the redirect.
 */
export const clearPlatformSessionCookie = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(hostCookieDeletion(PLATFORM_SESSION_COOKIE_NAME));

  updateTag(PLATFORM_SESSION_CACHE_TAG);
  await clearStepUpCookie();
};

/**
 * The `/login` path for a session the API rejected: flagged for the flash, and
 * carrying the proof that lets the proxy clear the cookie this request came
 * with. Reads the cookie but does not touch it, so it is safe while rendering.
 */
export const buildRejectedSessionLoginPath = async (
  returnTo: string | null | undefined
): Promise<string> =>
  buildLoginPath(returnTo, {
    revoked: true,
    sessionRejectionProof: await readSessionRejectionProof(
      PLATFORM_SESSION_COOKIE_NAME
    ),
  });

const sessionReauth = createSessionReauth({
  // The path `proxy.ts` recorded for this request, which `buildLoginPath`
  // sanitizes again, so a header written by anything else cannot turn the
  // redirect into an open one.
  buildRejectedLoginPath: async () => {
    const requestHeaders = await headers();

    return await buildRejectedSessionLoginPath(
      requestHeaders.get(RETURN_TO_HEADER_NAME)
    );
  },
  isUnauthenticatedError: isUnauthenticatedRpcError,
  resolveAccessToken,
});

export const {
  redirectToLogin,
  requireSession: requirePlatformSession,
  withSessionReauth: withPlatformSessionReauth,
} = sessionReauth;

/** Raise the redirect to login when any of these reads reported a rejection. */
export const redirectToLoginIfSessionRejected = (
  ...results: SessionRejectable[]
): Promise<void> => sessionReauth.redirectToLoginIfSessionRejected(results);

/**
 * The signed-in operator, or the redirect to `/login`.
 *
 * Every read the console makes with the service credential awaits this before
 * its cached body: that credential answers whoever asks, so the read itself is
 * what makes sure an operator is looking — a page cannot render the answer
 * unchecked, and neither can a Server Action. `GetMe` answers for this session
 * alone, so it stays private, and its own `stale` is what lets a session
 * revoked elsewhere be noticed on a later navigation.
 *
 * A `GetMe` that names nobody goes to `/login` too, as the console chrome
 * already sends it.
 */
export const verifyPlatformSession =
  async (): Promise<PlatformCurrentOperator> => {
    const result = await getPlatformCurrentOperator();

    if (!result.ok) {
      await redirectToLoginIfSessionRejected(result);
      redirect("/login");
    }

    return result.operator;
  };
