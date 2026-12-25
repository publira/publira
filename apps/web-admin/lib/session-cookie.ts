import { parseInstant } from "@publira/utils";
import {
  encryptSessionPayload,
  resolveAuthSecret,
  sessionCookieOptions,
  toCookieExpires,
} from "@publira/web-session";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";

import {
  ADMIN_SESSION_CACHE_TAG,
  ADMIN_SESSION_COOKIE_NAME,
  adminSessionAudience,
} from "./auth-shared";

export interface AdminSession {
  accessToken: string;
  expiresAt: Temporal.Instant;
}

/** A session the API issued, or `null` when it answered an unusable one. */
export const toAdminSession = (
  token: string | undefined,
  expiresAtRaw: string | undefined
): AdminSession | null => {
  const accessToken = token?.trim() ?? "";
  const expiresAt = parseInstant(expiresAtRaw ?? "");

  return accessToken && expiresAt ? { accessToken, expiresAt } : null;
};

/**
 * Seal the API session the console just earned into its own cookie.
 *
 * **Server Actions and Route Handlers only** — writing a cookie needs a
 * response whose headers are still open. A Route Handler that answers a
 * document navigation calls this one, since no client cache of an earlier
 * session survives the navigation; an Action calls
 * {@link writeAdminSessionCookie}.
 */
export const sealAdminSessionCookie = async (
  tenantId: string,
  session: AdminSession
): Promise<void> => {
  const sealed = await encryptSessionPayload(
    {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt.toString(),
    },
    resolveAuthSecret(),
    adminSessionAudience(tenantId)
  );

  const cookieStore = await cookies();

  cookieStore.set({
    ...sessionCookieOptions(toCookieExpires(session.expiresAt)),
    name: ADMIN_SESSION_COOKIE_NAME,
    value: sealed,
  });
};

/**
 * {@link sealAdminSessionCookie} for a Server Action, which also clears the
 * cached read of the cookie; `updateTag()` is rejected outside an Action. Both
 * the password alone and the second factor that finished the login afterwards
 * write the session through here.
 */
export const writeAdminSessionCookie = async (
  tenantId: string,
  session: AdminSession
): Promise<void> => {
  await sealAdminSessionCookie(tenantId, session);
  updateTag(ADMIN_SESSION_CACHE_TAG);
};
