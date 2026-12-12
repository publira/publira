import {
  hostCookieAttributes,
  hostCookieName,
} from "@publira/web-session/cookie-name";
import { cookies } from "next/headers";
import { z } from "zod";

/**
 * The address a reset was just requested for, handed from the request form to
 * the screen confirming it. It rides in a cookie rather than the query so the
 * address stays out of access logs, browser history, and `Referer`, and so a
 * link cannot make the confirmation name an address nobody submitted.
 *
 * The name takes the `__Host-` prefix outright: no release before wrote this
 * cookie, so there is no plain name to keep reading, and a sibling host cannot
 * plant one. A page cannot delete a cookie while it renders, so `maxAge` is
 * the only thing that ends it.
 */
export const RESET_PASSWORD_REQUESTED_EMAIL_COOKIE = hostCookieName(
  "publira_web_platform_reset_password_email"
);

export const RESET_PASSWORD_REQUESTED_EMAIL_MAX_AGE_SECONDS = 60;

const requestedEmailSchema = z.email();

/**
 * Keep the address for the confirmation screen.
 *
 * **Server Actions only** — writing a cookie needs a response whose headers
 * are still open.
 */
export const writeResetPasswordRequestedEmail = async (
  email: string
): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.set({
    ...hostCookieAttributes(),
    httpOnly: true,
    maxAge: RESET_PASSWORD_REQUESTED_EMAIL_MAX_AGE_SECONDS,
    name: RESET_PASSWORD_REQUESTED_EMAIL_COOKIE,
    sameSite: "lax",
    value: email,
  });
};

/**
 * The address the confirmation screen names, or an empty string when the
 * request carries none or one that is not an address. Reads `cookies()`, so
 * callers sit inside a `<Suspense>` boundary.
 */
export const readResetPasswordRequestedEmail = async (): Promise<string> => {
  const cookieStore = await cookies();

  const parsed = requestedEmailSchema.safeParse(
    cookieStore.get(RESET_PASSWORD_REQUESTED_EMAIL_COOKIE)?.value.trim() ?? ""
  );

  return parsed.success ? parsed.data : "";
};
