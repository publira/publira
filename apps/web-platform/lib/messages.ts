import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { SharedMessages } from "@publira/i18n/catalog";
import { loadLocaleMessages } from "@publira/i18n/messages";
import { bindMessages } from "@publira/intl";
import type { MessageAccessor, MessageKey } from "@publira/intl";

export type PlatformMessages = SharedMessages;

export { loadLocaleMessages as loadPlatformMessages } from "@publira/i18n/messages";

export type PlatformMessageKey = MessageKey<SharedMessages>;

export type PlatformMessageAccessor = MessageAccessor<SharedMessages>;

export type PlatformClientCatalog = Pick<SharedMessages, "platform">;

export type PlatformClientMessageKey = MessageKey<PlatformClientCatalog>;

export const loadPlatformClientMessages = async (
  locale: Locale
): Promise<PlatformClientCatalog> => {
  const { platform } = await loadLocaleMessages(locale);

  return { platform };
};

/** Explicit locale for Server Actions and reads keyed on the locale. */
export const getMessagesFor = async (
  locale: Locale
): Promise<PlatformMessageAccessor> =>
  bindMessages(await loadLocaleMessages(locale), toIntlLocale(locale));
