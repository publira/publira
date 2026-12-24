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

import {
  getAdminCurrentUser,
  isTenantAdminRole,
  isTenantEditorRole,
} from "./auth";
import type { AdminCurrentUser } from "./auth";
import {
  ADMIN_SESSION_CACHE_TAG,
  ADMIN_SESSION_COOKIE_NAME,
  buildLoginPath,
} from "./auth-shared";
import { getAccessToken } from "./session";
import { clearStepUpCookie } from "./step-up";

/**
 * Drop the local session cookie.
 *
 * **Server Actions only.** `cookies().delete()` needs a response whose headers
 * are still open, and `updateTag()` is rejected outside an Action, so this
 * cannot run while a page or layout renders. The re-authentication helpers below
 * therefore never call it — a rejected session is cleared by the proxy on the
 * `/login` request that follows the redirect.
 */
export const clearAdminSessionCookie = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(hostCookieDeletion(ADMIN_SESSION_COOKIE_NAME));

  await clearStepUpCookie();
  updateTag(ADMIN_SESSION_CACHE_TAG);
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
      ADMIN_SESSION_COOKIE_NAME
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
  resolveAccessToken: getAccessToken,
});

export const {
  redirectToLogin,
  requireSession: requireAdminSession,
  withSessionReauth: withAdminSessionReauth,
} = sessionReauth;

/** Raise the redirect to login when any of these reads reported a rejection. */
export const redirectToLoginIfSessionRejected = (
  ...results: SessionRejectable[]
): Promise<void> => sessionReauth.redirectToLoginIfSessionRejected(results);

/**
 * The signed-in operator of `tenantId`, or the redirect to `/login`.
 *
 * Every read the console makes with the service credential calls this before
 * its cached body: that credential answers whoever asks, so the read itself is
 * what makes sure the caller is an operator of the tenant it names — a page
 * cannot render the answer unchecked, and a Server Action that takes the
 * tenant from the client cannot read another tenant's records through it.
 * `GetMe` answers for this session alone, so it stays private, and its own
 * `stale` is what lets a session revoked elsewhere be noticed on a later
 * navigation.
 *
 * A `GetMe` that names nobody — a session this tenant does not know — goes to
 * `/login` too, as the console chrome already sends it.
 */
export const verifyAdminSession = async (
  tenantId: string
): Promise<AdminCurrentUser> => {
  const result = await getAdminCurrentUser(tenantId);

  if (!result.ok) {
    await redirectToLoginIfSessionRejected(result);
    redirect("/login");
  }

  return result.user;
};

/**
 * Whether the signed-in operator of `tenantId` holds a role `meets` admits.
 *
 * A session the API rejected goes to `/login`, as everywhere else; a `GetMe`
 * that answered nothing useful admits no role, so whatever this guards stays
 * hidden rather than shown to someone the console cannot name.
 */
const signedInRoleMeets = async (
  tenantId: string,
  meets: (role: string) => boolean
): Promise<boolean> => {
  const result = await getAdminCurrentUser(tenantId);
  await redirectToLoginIfSessionRejected(result);

  return result.ok && meets(result.user.role);
};

/** Whether the signed-in operator of `tenantId` is a tenant admin. */
export const isSignedInTenantAdmin = (tenantId: string): Promise<boolean> =>
  signedInRoleMeets(tenantId, isTenantAdminRole);

/**
 * Whether the signed-in operator of `tenantId` may write the catalogue: a
 * tenant editor or a tenant admin.
 */
export const isSignedInTenantEditor = (tenantId: string): Promise<boolean> =>
  signedInRoleMeets(tenantId, isTenantEditorRole);

/**
 * Whether the signed-in operator of `tenantId` writes the catalogue without
 * administering the tenant: a tenant editor, who changes who is credited and
 * not what any credit is paid.
 */
export const isSignedInTenantEditorButNotAdmin = (
  tenantId: string
): Promise<boolean> =>
  signedInRoleMeets(
    tenantId,
    (role) => isTenantEditorRole(role) && !isTenantAdminRole(role)
  );
