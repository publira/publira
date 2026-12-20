export type { MessageAccessor, MessageKey, MessageValues } from "@publira/intl";

export { negotiateInitialLocale } from "./accept-language";

export {
  bindMessages,
  getLocales,
  getLocaleLabel,
  isLocale,
  LOCALE_COOKIE_MAX_AGE,
  LOCALE_COOKIE_NAME,
  LOCALE_LANG_SCRIPT,
  parseLocale,
  parseLocaleCookie,
  PATH_LOCALE_LANG_SCRIPT,
  RESOLVED_LOCALE_COOKIE_NAME,
  toIntlLocale,
} from "./i18n";

export type { Locale } from "./i18n";

export type { SharedRpcDisposition } from "./rpc-disposition";
