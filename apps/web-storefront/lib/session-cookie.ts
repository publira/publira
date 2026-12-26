import {
  encryptSessionPayload,
  resolveAuthSecret,
  sessionCookieOptions,
  toCookieExpires,
} from "@publira/web-session";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";

import type { PublicSession } from "./auth";
import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
  publicSessionAudience,
} from "./auth-shared";

/**
 * {@link writePublicSessionCookie} without the cache tag, for a Route Handler
 * that answers with a document navigation, which leaves no client cache behind.
 */
export const sealPublicSessionCookie = async (
  session: PublicSession,
  tenantId: string
): Promise<void> => {
  const sealed = await encryptSessionPayload(
    {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt.toString(),
    },
    resolveAuthSecret(),
    publicSessionAudience(tenantId)
  );

  const cookieStore = await cookies();

  cookieStore.set({
    ...sessionCookieOptions(toCookieExpires(session.expiresAt)),
    name: PUBLIC_SESSION_COOKIE_NAME,
    value: sealed,
  });
};

/**
 * Seal a freshly minted access token into the local session cookie.
 *
 * **Server Actions only**, because the cookie write needs a response
 * whose headers are still open, and `updateTag()` is rejected outside an Action.
 *
 * Every Action that receives a token writes it through here — signing in, and
 * changing a password, which ends the token the request arrived with and hands
 * back its replacement. A caller that seals its own cookie is one that can
 * forget the cache tag, and a stale tag serves the previous token for as long
 * as the private cache holds it.
 */
export const writePublicSessionCookie = async (
  session: PublicSession,
  tenantId: string
): Promise<void> => {
  await sealPublicSessionCookie(session, tenantId);
  updateTag(getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME));
};
