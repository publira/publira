import { toIntlLocale } from "@publira/i18n";
import { getClientMessagesProps } from "@publira/intl/server";
import type { ReactNode } from "react";

import { getLocale } from "#lib/locale";
import { loadPlatformClientMessages } from "#lib/messages";

import { PlatformCatalogProvider } from "./platform-messages-context";

export const PlatformMessagesProvider = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const locale = await getLocale();

  const props = getClientMessagesProps(toIntlLocale(locale), () =>
    loadPlatformClientMessages(locale)
  );

  return (
    <PlatformCatalogProvider {...props}>{children}</PlatformCatalogProvider>
  );
};
