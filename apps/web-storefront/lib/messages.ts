import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { SharedMessages } from "@publira/i18n/catalog";
import { loadLocaleMessages } from "@publira/i18n/messages";
import { bindMessages } from "@publira/intl";
import type { MessageAccessor, MessageKey } from "@publira/intl";

export type StorefrontMessages = SharedMessages;

export { loadLocaleMessages as loadStorefrontMessages } from "@publira/i18n/messages";

export type StorefrontMessageKey = MessageKey<SharedMessages>;

export type StorefrontMessageAccessor = MessageAccessor<SharedMessages>;

export type StorefrontClientCatalog = Pick<SharedMessages, "storefront">;

export type StorefrontClientMessageAccessor =
  MessageAccessor<StorefrontClientCatalog>;

export type StorefrontClientMessageKey = MessageKey<StorefrontClientCatalog>;

export const loadStorefrontClientMessages = async (
  locale: Locale
): Promise<StorefrontClientCatalog> => {
  const { storefront } = await loadLocaleMessages(locale);

  return { storefront };
};

/** Explicit locale for Server Actions and reads keyed on the locale. */
export const getMessagesFor = async (
  locale: Locale
): Promise<StorefrontMessageAccessor> =>
  bindMessages(await loadLocaleMessages(locale), toIntlLocale(locale));
