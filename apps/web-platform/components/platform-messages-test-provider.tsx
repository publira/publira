import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { ReactNode } from "react";

import { PlatformCatalogProvider } from "./platform-messages-context";

export const PlatformMessagesTestProvider = ({
  children,
  locale,
}: {
  children: ReactNode;
  locale: Locale;
}) => (
  <PlatformCatalogProvider
    locale={toIntlLocale(locale)}
    messages={{ platform: sharedCatalog(locale).platform }}
  >
    {children}
  </PlatformCatalogProvider>
);
