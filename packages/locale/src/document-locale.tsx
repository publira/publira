"use client";

import {
  LOCALE_COOKIE_NAME,
  parseLocaleCookie,
  RESOLVED_LOCALE_COOKIE_NAME,
} from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { useEffect } from "react";

const readCookie = (name: string): string => {
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${name}=([^;]*)`, "u")
  );

  if (!match?.[1]) {
    return "";
  }

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
};

/**
 * The locale the browser alone can name, from the two cookies a console's
 * responses carry: `publira_locale`, the operator's own choice, then
 * `publira_resolved_locale`, the stored default `proxy.ts` publishes. It is the
 * order `LOCALE_LANG_SCRIPT` in `@publira/i18n` applies them in, and
 * `undefined` for a browser that holds neither, such as before the platform is
 * set up.
 */
const readCookieLocale = (): Locale | undefined =>
  parseLocaleCookie(readCookie(LOCALE_COOKIE_NAME)) ??
  parseLocaleCookie(readCookie(RESOLVED_LOCALE_COOKIE_NAME));

/**
 * Writes `<html lang>` back after a console's root layout remounts.
 *
 * The `<head>` script names the language once per document. Switching the
 * display language changes the `[locale]` root parameter, and React mounts the
 * root layout afresh for it, which clears the attributes of the `<html>` it
 * renders without a `lang`. Mounting again is what runs this, so it applies the
 * script's rule to the cookies as they now stand.
 */
export const DocumentLocale = (): null => {
  useEffect(() => {
    const locale = readCookieLocale();

    if (locale) {
      document.documentElement.lang = locale;
    }
  }, []);

  return null;
};
