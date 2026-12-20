import type { Locale } from "@publira/i18n";
import type { SharedMessages } from "@publira/i18n/catalog";
import { loadLocaleMessageCatalog } from "@publira/i18n/messages";
import { bindMessages } from "@publira/intl";
import type { MessageAccessor, MessageKey, MessageValues } from "@publira/intl";

export type EmailMessageKey = MessageKey<SharedMessages>;

export type Messages = MessageAccessor<SharedMessages>;

export const loadEmailMessages = async (locale: Locale): Promise<Messages> => {
  const { catalog, locale: intlLocale } =
    await loadLocaleMessageCatalog(locale);

  return bindMessages(catalog, intlLocale);
};

export const emailMessage = (
  messages: Messages,
  key: EmailMessageKey,
  values?: MessageValues
): string => messages(key, values);
