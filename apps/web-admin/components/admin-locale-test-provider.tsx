import type { Locale } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { ReactNode } from "react";

import { AdminLocaleContextProvider } from "./admin-locale-context";

export const AdminLocaleTestProvider = ({
  children,
  locale,
}: {
  children: ReactNode;
  locale: Locale;
}) => (
  <AdminLocaleContextProvider
    locale={locale}
    messages={{ admin: sharedCatalog(locale).admin }}
  >
    {children}
  </AdminLocaleContextProvider>
);
