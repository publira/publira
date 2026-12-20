import type { ReactNode } from "react";

import { getLocale } from "#lib/locale";
import { loadAdminClientMessages } from "#lib/messages";

import { AdminLocaleContextProvider } from "./admin-locale-context";

export const AdminLocaleProvider = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const locale = await getLocale();

  return (
    <AdminLocaleContextProvider
      locale={locale}
      messages={loadAdminClientMessages(locale)}
    >
      {children}
    </AdminLocaleContextProvider>
  );
};
