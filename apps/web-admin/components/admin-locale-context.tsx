"use client";

import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { MessageValues } from "@publira/intl";
import { createClientMessages } from "@publira/intl/client";
import { createContext, use } from "react";
import type { ReactNode } from "react";

import type { AdminClientMessageKey, AdminClientMessages } from "#lib/messages";

const LocaleContext = createContext<Locale | null>(null);

const { ClientMessagesProvider, useClientMessages } =
  createClientMessages<AdminClientMessages>();

export { useClientMessages };

export const AdminLocaleContextProvider = ({
  children,
  locale,
  messages,
}: {
  children: ReactNode;
  locale: Locale;
  messages: AdminClientMessages | Promise<AdminClientMessages>;
}) => (
  <LocaleContext value={locale}>
    <ClientMessagesProvider locale={toIntlLocale(locale)} messages={messages}>
      {children}
    </ClientMessagesProvider>
  </LocaleContext>
);

export const useAdminLocale = (): Locale => {
  const locale = use(LocaleContext);

  if (locale === null) {
    throw new Error("AdminLocaleProvider is required.");
  }

  return locale;
};

export const ClientMessage = ({
  message,
  values,
}: {
  message: AdminClientMessageKey;
  values?: MessageValues;
}): string => useClientMessages()(message, values);
