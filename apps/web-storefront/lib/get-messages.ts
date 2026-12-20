import { loadLocaleMessageCatalog } from "@publira/i18n/messages";
import { createGetMessages } from "@publira/intl/server";

import { getLocale } from "./locale";
import type { StorefrontMessageAccessor } from "./messages";

export const getMessages: () => Promise<StorefrontMessageAccessor> =
  createGetMessages(loadLocaleMessageCatalog, getLocale);
