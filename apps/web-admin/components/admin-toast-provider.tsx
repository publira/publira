"use client";

import * as Toast from "@publira/ui-components/toast";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { useClientMessages } from "./client-message";

/**
 * Reads the catalog inside the toast rather than in the provider: the provider
 * wraps every signed-in route, and a read there would hold back each route's
 * static shell, while a toast is only drawn once one is raised.
 */
const AdminToastClose = () => {
  const t = useClientMessages();

  return <Toast.Close aria-label={t("admin.common.close")} />;
};

/**
 * The region is drawn before any toast is raised, so its read waits under a
 * boundary of its own instead of holding back the routes beside it.
 */
const AdminToastStack = () => {
  const t = useClientMessages();

  return (
    <Toast.Stack aria-label={t("admin.common.toast_region")}>
      <AdminToastClose />
    </Toast.Stack>
  );
};

export const AdminToastProvider = ({ children }: { children: ReactNode }) => (
  <Toast.Provider>
    {children}
    <Suspense>
      <AdminToastStack />
    </Suspense>
  </Toast.Provider>
);
