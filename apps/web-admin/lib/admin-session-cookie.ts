import {
  encryptSessionPayload,
  resolveAuthSecret,
  sessionCookieOptions,
} from "@publira/web-session";
import { hostCookieWrites } from "@publira/web-session/cookie-name";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";

import {
  ADMIN_SESSION_CACHE_TAG,
  ADMIN_SESSION_COOKIE_NAME,
  adminSessionAudience,
} from "./admin-auth-shared";
import { toCookieExpires } from "./cookie-expiry";

export interface AdminSession {
  accessToken: string;
  expiresAt: Temporal.Instant;
}

/**
 * Seal the API session the console just earned into its own cookie.
 *
 * **Server Actions only** — writing a cookie needs a response whose headers are
 * still open, and `updateTag()` is rejected outside an Action. Both places a session can begin write it through here: the
 * password alone, and the second factor that finished the login afterwards.
 */
export const writeAdminSessionCookie = async (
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

  for (const cookie of hostCookieWrites({
    ...sessionCookieOptions(toCookieExpires(session.expiresAt)),
    name: ADMIN_SESSION_COOKIE_NAME,
    value: sealed,
  })) {
    cookieStore.set(cookie);
  }

  updateTag(ADMIN_SESSION_CACHE_TAG);
};
