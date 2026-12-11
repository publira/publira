import { proveSessionRejection, resolveAuthSecret } from "@publira/web-session";
import {
  hostCookieDeletions,
  readHostCookie,
} from "@publira/web-session/cookie-name";
import { updateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { resolveAccessToken } from "./api-client";
import { getPlatformCurrentOperator } from "./auth";
import type { PlatformCurrentOperator } from "./auth";
import {
  buildLoginPath,
  isUnauthenticatedError,
  PLATFORM_SESSION_CACHE_TAG,
  PLATFORM_SESSION_COOKIE_NAME,
  RETURN_TO_HEADER_NAME,
  sanitizeRedirectPath,
} from "./auth-shared";
import { clearStepUpCookie } from "./step-up";

/**
 * Reported by a read that runs inside a `"use cache"` scope, where the redirect
 * below cannot be raised: `requiresSignIn` says the API rejected the session, so
 * the caller raises it outside the scope instead of rendering a failure the
 * operator can do nothing about.
 */
export interface SessionRejectable {
  ok: boolean;
  requiresSignIn?: boolean;
}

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

  for (const cookie of hostCookieDeletions(PLATFORM_SESSION_COOKIE_NAME)) {
    cookieStore.delete(cookie);
  }

  updateTag(PLATFORM_SESSION_CACHE_TAG);
  await clearStepUpCookie();
};

/**
 * Where login should send the operator back to: the path `proxy.ts` recorded
 * for this request, sanitized again here so a header written by anything else
 * cannot turn the redirect into an open one.
 */
const resolveReturnTo = async (): Promise<string> => {
  const requestHeaders = await headers();

  return sanitizeRedirectPath(requestHeaders.get(RETURN_TO_HEADER_NAME));
};

/**
 * The `/login` path for a session the API rejected: flagged for the flash, and
 * carrying the proof that lets the proxy clear the cookie this request came
 * with. Reads the cookie but does not touch it, so it is safe while rendering.
 */
export const buildRejectedSessionLoginPath = async (
  returnTo: string | null | undefined
): Promise<string> => {
  const cookieStore = await cookies();

  const cookieValue =
    readHostCookie(cookieStore, PLATFORM_SESSION_COOKIE_NAME) ?? "";

  return buildLoginPath(returnTo, {
    revoked: true,
    sessionRejectionProof: cookieValue
      ? await proveSessionRejection(cookieValue, resolveAuthSecret())
      : undefined,
  });
};

/**
 * Send the operator to `/login`, flagged as a rejected session so the proxy
 * clears the cookie. Safe to call while rendering — the cookie is not touched
 * here — but not from inside a `"use cache"` scope, which may read neither
 * headers nor raise the redirect.
 */
export const redirectToLogin = async (): Promise<never> => {
  redirect(await buildRejectedSessionLoginPath(await resolveReturnTo()));
};

/**
 * Raise the re-authentication redirect for reads that reported the rejection as
 * a value, because they ran inside a `"use cache"` scope.
 *
 * Variadic because a screen usually awaits several session-scoped reads at once
 * and any one of them rejecting means the same thing.
 */
export const redirectToLoginIfSessionRejected = async (
  ...results: SessionRejectable[]
): Promise<void> => {
  if (results.some((result) => result.requiresSignIn)) {
    await redirectToLogin();
  }
};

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

/**
 * Resolve the session for work that must not run without one.
 *
 * A Server Action is its own request, so it authenticates independently of the
 * route that rendered the form it was submitted from.
 */
export const requirePlatformSession = async (): Promise<string> => {
  const accessToken = await resolveAccessToken();

  if (!accessToken) {
    await redirectToLogin();
  }

  return accessToken;
};

/**
 * Run an authenticated call, turning a session the API rejects — or one that is
 * already gone locally — into the re-authentication flow.
 *
 * The token is resolved first because a missing cookie never reaches the API: a
 * `lib/` mutation that finds no token returns "Your session is no longer valid.
 * Please sign in again." as an Action state, which is the form error this flow
 * exists to replace. `requirePlatformSession()` raises the redirect instead.
 *
 * Of the API's own rejections only `Code.Unauthenticated` qualifies. Everything
 * else — a wrong password, a validation failure, an outage — propagates
 * unchanged, so a business error is never mistaken for a lost session.
 */
export const withPlatformSessionReauth = async <T>(
  run: () => Promise<T>
): Promise<T> => {
  await requirePlatformSession();

  try {
    return await run();
  } catch (error) {
    if (isUnauthenticatedError(error)) {
      await redirectToLogin();
    }

    throw error;
  }
};
