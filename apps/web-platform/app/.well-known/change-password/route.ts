import { readHostCookie } from "@publira/web-session/cookie-name";
import type { NextRequest } from "next/server";

import {
  hasActivePlatformSessionCookie,
  PLATFORM_SESSION_COOKIE_NAME,
} from "#lib/auth-shared";
import { CHANGE_PASSWORD_FORM_PATH } from "#lib/change-password-path";

/**
 * The change-password URL a password manager opens for this console
 * (https://www.w3.org/TR/change-password-url/), answered with a temporary
 * redirect as that spec asks.
 *
 * A signed-in operator changes the password on `/account`. One who is signed
 * out goes to the reset flow, which needs no session and serves a forgotten
 * password too.
 */
export const GET = async (request: NextRequest) => {
  const signedIn = await hasActivePlatformSessionCookie(
    readHostCookie(request.cookies, PLATFORM_SESSION_COOKIE_NAME)
  );

  return new Response(null, {
    headers: {
      Location: signedIn ? CHANGE_PASSWORD_FORM_PATH : "/reset-password",
    },
    status: 302,
  });
};
