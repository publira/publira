import { createLocaleMessagesProvider } from "@publira/locale/messages-provider";

import { loadAdminClientMessages } from "#lib/messages";

import { AdminLocaleContextProvider } from "./admin-locale-context";

/**
 * Carries the request's locale and its catalog to the Client Components below,
 * which read them through `useAdminLocale()`, `<ClientMessage>`, and
 * `useClientMessages()`.
 */
export const AdminLocaleProvider = createLocaleMessagesProvider(
  AdminLocaleContextProvider,
  loadAdminClientMessages
);
