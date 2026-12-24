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
  PLATFORM_SESSION_AUDIENCE,
  PLATFORM_SESSION_CACHE_TAG,
  PLATFORM_SESSION_COOKIE_NAME,
} from "./auth-shared";

export interface PlatformSession {
  accessToken: string;
  expiresAt: Temporal.Instant;
}

/** A session the API issued, or `null` when it answered an unusable one. */
export const toPlatformSession = (
  token: string | undefined,
  expiresAtRaw: string | undefined
): PlatformSession | null => {
  const accessToken = token?.trim() ?? "";
  const expiresAt = parseInstant(expiresAtRaw ?? "");

  if (!(accessToken && expiresAt)) {
    return null;
  }

  return { accessToken, expiresAt };
};

/**
 * Seal the API session the console just earned into its own cookie.
 *
 * **Server Actions and Route Handlers only** — writing a cookie needs a
 * response whose headers are still open. A Route Handler that answers a
 * document navigation calls this one, since no client cache of an earlier
 * session survives the navigation; an Action calls
 * {@link writePlatformSessionCookie}.
 */
export const sealPlatformSessionCookie = async (
  session: PlatformSession
): Promise<void> => {
  const sealed = await encryptSessionPayload(
    {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt.toString(),
    },
    resolveAuthSecret(),
    PLATFORM_SESSION_AUDIENCE
  );

  const cookieStore = await cookies();

  cookieStore.set({
    ...sessionCookieOptions(toCookieExpires(session.expiresAt)),
    name: PLATFORM_SESSION_COOKIE_NAME,
    value: sealed,
  });
};

/**
 * {@link sealPlatformSessionCookie} for a Server Action, which also clears the
 * cached read of the cookie; `updateTag()` is rejected outside an Action. Both
 * the password alone and the second factor that finished the sign-in
 * afterwards write the session through here.
 */
export const writePlatformSessionCookie = async (
  session: PlatformSession
): Promise<void> => {
  await sealPlatformSessionCookie(session);
  updateTag(PLATFORM_SESSION_CACHE_TAG);
};
