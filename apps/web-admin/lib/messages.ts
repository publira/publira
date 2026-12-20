import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { SharedMessages } from "@publira/i18n/catalog";
import { loadLocaleMessages } from "@publira/i18n/messages";
import { bindMessages } from "@publira/intl";
import type { MessageAccessor, MessageKey } from "@publira/intl";

export type AdminMessages = SharedMessages;

export { loadLocaleMessages as loadAdminMessages } from "@publira/i18n/messages";

export type AdminMessageKey = MessageKey<SharedMessages>;

export type AdminMessageAccessor = MessageAccessor<SharedMessages>;

export type AdminClientMessages = Pick<SharedMessages, "admin">;

export type AdminClientMessageAccessor = MessageAccessor<AdminClientMessages>;

export type AdminClientMessageKey = MessageKey<AdminClientMessages>;

export const loadAdminClientMessages = async (
  locale: Locale
): Promise<AdminClientMessages> => {
  const { admin } = await loadLocaleMessages(locale);

  return { admin };
};

/** Explicit locale for Server Actions and reads keyed on the locale. */
export const getMessagesFor = async (
  locale: Locale
): Promise<AdminMessageAccessor> =>
  bindMessages(await loadLocaleMessages(locale), toIntlLocale(locale));
