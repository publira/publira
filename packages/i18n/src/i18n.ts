/**
 * Catalogs live at the repo-root `locales/*.json` so Go, Next.js, and Flutter
 * read the same files.
 */

import { bindMessages as bindIntlMessages } from "@publira/intl";
import type { MessageAccessor, MessageTree } from "@publira/intl";
import { profileCookieName } from "@publira/web-session/cookie-name";

import {
  getIntlLocale,
  getLocaleLabel as getLocaleLabelForSupportedLocale,
  getLocales,
} from "./__generated__/locale-registry";
import type { Locale } from "./__generated__/locale-registry";

export { getLocales } from "./__generated__/locale-registry";

export type { Locale } from "./__generated__/locale-registry";

/** Cookie that stores the UI locale for apps that do not put lang in the URL. */
export const LOCALE_COOKIE_NAME: string = profileCookieName("publira_locale");

/**
 * A year, in seconds. The locale is a preference rather than session state, so
 * the cookie is meant to outlive the sign-in that set it.
 */
export const LOCALE_COOKIE_MAX_AGE: number = 60 * 60 * 24 * 365;

/**
 * Cookie that carries the display locale the **server** resolved, so the
 * browser can name it without a read of its own.
 *
 * It is not a choice and must never be treated as one: the app's proxy writes
 * the stored default it just read, and {@link LOCALE_COOKIE_NAME} — where an
 * app has one — always wins over it. Two things in the browser have no way to
 * reach that stored value otherwise — `<html lang>`, which a root layout does
 * not read, and the client error boundary, which renders precisely when the
 * API that holds the value is unreachable.
 * Without it both fall back to `Accept-Language`, so a console whose saved
 * language is `ja` answers an outage in English.
 *
 * The server never resolves a locale *from* this cookie. It reads the setting
 * itself, and this is the copy it leaves behind for the browser.
 */
export const RESOLVED_LOCALE_COOKIE_NAME: string = profileCookieName(
  "publira_resolved_locale"
);

/**
 * Source of the inline `<head>` script that applies the locale cookie to
 * `<html lang>` before the browser paints.
 *
 * An app that keeps the locale in a cookie cannot resolve `<html lang>` on the
 * server: under Cache Components a `cookies()` read above every `<Suspense>`
 * boundary leaves the route with no static shell, and the `<html>` element has
 * no child boundary the read could move into. So the root layout renders only
 * what it knows statically — in both consoles, no `lang` at all — and this
 * script writes the attribute while the document is still being parsed, the
 * pattern Next.js documents for cookie-driven `<html>` attributes ("How to
 * prevent flash before hydration").
 *
 * Two cookies can name that locale, and the script reads them in the order the
 * server resolves them: {@link LOCALE_COOKIE_NAME}, the reader's own choice,
 * then {@link RESOLVED_LOCALE_COOKIE_NAME}, the stored console default the
 * proxy resolved for this request. A value is applied when, and only when, it
 * is one of {@link getLocales}; when neither cookie names one the attribute is
 * left exactly as the server rendered it, so nothing here turns "no locale was
 * resolved" into a language. An undecodable value stops the script rather than
 * falling through — a cookie that cannot be read says nothing about which of
 * the two it was meant to be.
 *
 * Two things follow for the caller. The element needs
 * `suppressHydrationWarning`, because the DOM no longer matches what React
 * rendered. And the UI that changes the cookie has to set
 * `document.documentElement.lang` itself, once its Server Action resolved:
 * this script runs on a full page load only, and the statically rendered
 * attribute is identical across renders, so React has no reason to touch the
 * DOM after the Action.
 *
 * Everything interpolated below is a constant of this module, so no
 * request-derived value reaches the script source.
 */
export const LOCALE_LANG_SCRIPT: string = `(function(){try{var s=${JSON.stringify(getLocales())};var p=function(n){var m=document.cookie.match(new RegExp("(?:^|; )"+n+"=([^;]*)"));if(!m){return""}var l=decodeURIComponent(m[1]).trim();return s.indexOf(l)<0?"":l};var l=p(${JSON.stringify(LOCALE_COOKIE_NAME)})||p(${JSON.stringify(RESOLVED_LOCALE_COOKIE_NAME)});if(l){document.documentElement.lang=l}}catch(e){}})()`;

/**
 * Source of the inline `<head>` script that applies the locale the **URL**
 * names to `<html lang>`, for an app that keeps the locale in the path.
 *
 * `web-storefront` serves the tenant's default locale from an unprefixed path
 * and every other locale from `/{locale}/...`, so the first path segment names
 * the locale in every case but the default one — and there
 * {@link RESOLVED_LOCALE_COOKIE_NAME} carries the default the proxy resolved
 * for this very response. The script reads the two in that order and applies a
 * value only when it is one of {@link getLocales}; anything else leaves the
 * attribute exactly as the server rendered it, so nothing here turns "no locale
 * was resolved" into a language.
 *
 * The attribute is written rather than rendered for the reason
 * {@link LOCALE_LANG_SCRIPT} gives, so the element ships with no `lang` and
 * with `suppressHydrationWarning`.
 *
 * The same caveat applies as to {@link LOCALE_LANG_SCRIPT}, and for the same
 * reason: this runs on a full page load only. Moving between locales is a
 * client-side navigation there, which re-renders that attribute-less element,
 * so the app has to write `document.documentElement.lang` itself once the
 * navigation has committed.
 *
 * Everything interpolated below is a constant of this module, so no
 * request-derived value reaches the script source.
 */
export const PATH_LOCALE_LANG_SCRIPT: string = `(function(){try{var s=${JSON.stringify(getLocales())};var f=function(v){var l=(v||"").trim();return s.indexOf(l)<0?"":l};var l=f(location.pathname.split("/")[1]);if(!l){var m=document.cookie.match(new RegExp("(?:^|; )"+${JSON.stringify(RESOLVED_LOCALE_COOKIE_NAME)}+"=([^;]*)"));l=m?f(decodeURIComponent(m[1])):""}if(l){document.documentElement.lang=l}}catch(e){}})()`;

const LOCALE_SET: ReadonlySet<string> = new Set(getLocales());

export const isLocale = (value: unknown): value is Locale =>
  typeof value === "string" && LOCALE_SET.has(value);

/**
 * The locale `value` names, or `undefined` when it names none.
 *
 * Unknown, empty, and absent values are not locales, and nothing here
 * invents one for them. What a missing choice means — a stored tenant or
 * platform default, an `Accept-Language` candidate, or a failure the reader has
 * to be told about — differs per call site, so the caller decides it.
 */
export const parseLocale = (
  value: string | null | undefined
): Locale | undefined => getLocales().find((locale) => locale === value);

/**
 * Parse the **value** of the locale cookie. Does not call `cookies()`.
 * Surrounding whitespace is trimmed; a cookie that is unset or holds anything
 * else is `undefined`, the same as no cookie at all.
 */
export const parseLocaleCookie = (
  value: string | null | undefined
): Locale | undefined => parseLocale(value?.trim());

/** BCP 47 tag for `Intl.DateTimeFormat`. `<html lang>` keeps the locale code. */
export const toIntlLocale = (locale: Locale): string => getIntlLocale(locale);

/** Display name configured for a supported locale. */
export const getLocaleLabel = (locale: Locale): string =>
  getLocaleLabelForSupportedLocale(locale);

/** Bind a Publira catalog to the formatting tag registered for its locale. */
export const bindMessages = <TCatalog extends MessageTree>(
  catalog: TCatalog,
  locale: Locale
): MessageAccessor<TCatalog> => bindIntlMessages(catalog, toIntlLocale(locale));
