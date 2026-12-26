import { readHostCookie } from "@publira/cookie-name";
import type { HostCookieAttributes } from "@publira/cookie-name";

/** Below the 4,096 bytes a browser keeps of one cookie, its name included. */
const PART_LENGTH = 3500;

/**
 * The cookies a value kept under `name` can take. Two parts and no more: every
 * request to the app carries them, and a proxy that takes 8 KB of a header
 * would refuse them all until the cookies expire.
 */
const partNames = (name: string) => [name, `${name}_2`] as const;

/** What `cookies().set()` takes, for a cookie that may need a second part. */
interface SplitCookie extends HostCookieAttributes {
  httpOnly: true;
  maxAge: number;
  name: string;
  sameSite: "lax" | "none" | "strict";
  value: string;
}

/** What `cookies().delete()` takes, with the attributes the cookie was set with. */
type SplitCookieDeletion = HostCookieAttributes & { name: string };

/** The part of `await cookies()` these write through. */
interface CookieWriter {
  delete: (cookie: SplitCookieDeletion) => void;
  set: (cookie: SplitCookie) => void;
}

/** Delete the cookie and the part it may continue in. */
export const deleteSplitCookie = (
  cookies: Pick<CookieWriter, "delete">,
  { name, ...attributes }: SplitCookieDeletion
): void => {
  for (const partName of partNames(name)) {
    cookies.delete({ ...attributes, name: partName });
  }
};

/**
 * Set a cookie whose ASCII value can outgrow the size a browser keeps of one,
 * continuing it in a second cookie. Answers `false` when the value fits
 * neither, and then leaves nothing of an earlier value either.
 */
export const writeSplitCookie = (
  cookies: CookieWriter,
  { name, value, ...attributes }: SplitCookie
): boolean => {
  const names = partNames(name);
  const { path, secure } = attributes;

  if (value.length > PART_LENGTH * names.length) {
    deleteSplitCookie(cookies, { name, path, secure });

    return false;
  }

  for (const [index, partName] of names.entries()) {
    const part = value.slice(index * PART_LENGTH, (index + 1) * PART_LENGTH);

    if (part) {
      cookies.set({ ...attributes, name: partName, value: part });
    } else {
      // The rest of a longer value kept before would be read as this one's.
      cookies.delete({ name: partName, path, secure });
    }
  }

  return true;
};

/** The value {@link writeSplitCookie} kept, or an empty string without one. */
export const readSplitCookie = (
  cookies: Parameters<typeof readHostCookie>[0],
  name: string
): string =>
  partNames(name)
    .map((partName) => readHostCookie(cookies, partName)?.trim() ?? "")
    .join("");
