import type { ReactNode } from "react";

import { AdminLocaleTestProvider } from "./admin-locale-test-provider";
import { AdminToastProvider } from "./admin-toast-provider";

/** What the layouts put around every page: the English catalog and the toasts. */
export const AdminPageTestProvider = ({
  children,
}: {
  children: ReactNode;
}) => (
  <AdminLocaleTestProvider locale="en">
    <AdminToastProvider>{children}</AdminToastProvider>
  </AdminLocaleTestProvider>
);
