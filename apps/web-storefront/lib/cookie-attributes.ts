import type { HostCookieAttributes } from "@publira/web-session/cookie-name";
import { hostCookieAttributes } from "@publira/web-session/cookie-name";

/** The attributes {@link cookieAttributes} gives every cookie of this app. */
export interface CookieAttributes extends HostCookieAttributes {
  httpOnly: true;
  sameSite: "lax";
}

/**
 * The attributes every cookie this app writes starts from: host-only, since
 * none names a `Domain`, `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure`
 * where the app's cookies are, which a `hostCookieName` cookie needs. A cookie
 * adds its name, value, and lifetime, and overrides an attribute only where it
 * has a reason to.
 */
export const cookieAttributes = (): CookieAttributes => ({
  ...hostCookieAttributes(),
  httpOnly: true,
  sameSite: "lax",
});
