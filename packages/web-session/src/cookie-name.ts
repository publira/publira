const COOKIE_SUFFIX_PATTERN = /^-[a-z][a-z0-9-]{0,31}$/u;

/**
 * Adds the selected local development profile to a Cookie name.
 *
 * Cookies are scoped by host, not port. Development profiles therefore use a
 * suffix when the same app is open on two profile-specific ports of localhost.
 * Deployments leave `PUBLIRA_COOKIE_SUFFIX` unset and retain their established
 * Cookie names.
 */
export const profileCookieName = (baseName: string): string => {
  const suffix = process.env.PUBLIRA_COOKIE_SUFFIX?.trim() ?? "";

  if (!suffix) {
    return baseName;
  }

  if (!COOKIE_SUFFIX_PATTERN.test(suffix)) {
    throw new Error("PUBLIRA_COOKIE_SUFFIX must match -[a-z][a-z0-9-]{0,31}");
  }

  return `${baseName}${suffix}`;
};

/**
 * Whether the app writes its cookies `Secure`: in a production build, the one
 * a deployment serves over HTTPS.
 */
export const secureCookies = (): boolean =>
  process.env.NODE_ENV === "production";

const HOST_COOKIE_PREFIX = "__Host-";

/**
 * {@link profileCookieName} for a cookie that no other host may write, with
 * the `__Host-` prefix whenever the app's cookies are `Secure`.
 *
 * A cookie written without `Domain` is sent back only to the host that wrote
 * it, but under a plain name a browser also takes one that a sibling host
 * wrote with `Domain=<parent>`, and sends both. Sites on a shared parent
 * domain that is not a public suffix could then plant a sign-in on each
 * other's readers and staff. A browser takes a `__Host-` cookie only from a
 * secure origin, with `Secure`, `Path=/`, and no `Domain`, so no sibling can
 * write one. Such a cookie is written with {@link hostCookieAttributes}, or
 * the browser ignores the `Set-Cookie`.
 *
 * The release before the prefix reads and writes the plain name alone, and an
 * install runs two releases side by side while it replaces its processes one
 * at a time or rolls one back. A browser then carries what either release
 * wrote, and a cookie the release before updates or deletes under the plain
 * name leaves the prefixed one as it was. So the prefix comes in over three
 * releases: this one writes and deletes both names
 * ({@link hostCookieWrites}, {@link hostCookieDeletions}) and still reads the
 * plain one ({@link readHostCookie}); the next reads the prefixed one and
 * still writes both; the one after writes the prefixed one alone.
 */
export const hostCookieName = (baseName: string): string => {
  const name = profileCookieName(baseName);

  return secureCookies() ? `${HOST_COOKIE_PREFIX}${name}` : name;
};

/**
 * The name a {@link hostCookieName} cookie had before it carried the prefix,
 * which the release before reads and writes.
 */
export const legacyCookieName = (name: string): string =>
  name.startsWith(HOST_COOKIE_PREFIX)
    ? name.slice(HOST_COOKIE_PREFIX.length)
    : name;

/** Both names of a {@link hostCookieName} cookie, or the one it has. */
const hostCookieNames = (name: string): string[] => {
  const legacyName = legacyCookieName(name);

  return legacyName === name ? [name] : [name, legacyName];
};

/** The attributes a {@link hostCookieName} cookie must be written with. */
export interface HostCookieAttributes {
  path: "/";
  secure: boolean;
}

export const hostCookieAttributes = (): HostCookieAttributes => ({
  path: "/",
  secure: secureCookies(),
});

/** The cookies a request carries, as Next.js reads them. */
interface CookieReader {
  get: (name: string) => { value: string } | undefined;
}

/**
 * The value of the {@link hostCookieName} cookie `name` among `cookies`, read
 * under its plain name: the one name the release before keeps current, which
 * this release writes and deletes beside the prefixed one.
 */
export const readHostCookie = (
  cookies: CookieReader,
  name: string
): string | undefined => cookies.get(legacyCookieName(name))?.value;

/**
 * What to hand `cookies().set()` for a {@link hostCookieName} cookie: `cookie`
 * under each of its names.
 */
export const hostCookieWrites = <const TCookie extends { name: string }>(
  cookie: TCookie
): TCookie[] =>
  hostCookieNames(cookie.name).map((name) => ({ ...cookie, name }));

/**
 * What to hand `cookies().delete()` for a {@link hostCookieName} cookie, once
 * per name. Deleting by name alone sends no `Secure`, and a browser ignores
 * that `Set-Cookie` for a `__Host-` name, leaving the cookie in place.
 */
export const hostCookieDeletions = (
  name: string
): (HostCookieAttributes & { name: string })[] =>
  hostCookieNames(name).map((cookieName) => ({
    ...hostCookieAttributes(),
    name: cookieName,
  }));
