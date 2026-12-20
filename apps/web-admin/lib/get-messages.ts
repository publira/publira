import { loadLocaleMessageCatalog } from "@publira/i18n/messages";
import { createGetMessages } from "@publira/intl/server";

import { getLocale } from "./locale";
import type { AdminMessageAccessor } from "./messages";

export const getMessages: () => Promise<AdminMessageAccessor> =
  createGetMessages(loadLocaleMessageCatalog, getLocale);
