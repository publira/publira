import { toIntlLocale } from "@publira/i18n";
import { getClientMessagesProps } from "@publira/intl/server";
import type { ReactNode } from "react";

import { getLocale } from "#lib/locale";
import { loadStorefrontClientMessages } from "#lib/messages";

import { StorefrontCatalogProvider } from "./storefront-messages-context";

export const StorefrontMessagesProvider = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const locale = await getLocale();

  const props = getClientMessagesProps(toIntlLocale(locale), () =>
    loadStorefrontClientMessages(locale)
  );

  return (
    <StorefrontCatalogProvider {...props}>{children}</StorefrontCatalogProvider>
  );
};
