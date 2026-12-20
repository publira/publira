import { loadLocaleMessageCatalog } from "@publira/i18n/messages";
import { createGetMessages } from "@publira/intl/server";

import { getLocale } from "./locale";
import type { PlatformMessageAccessor } from "./messages";

export const getMessages: () => Promise<PlatformMessageAccessor> =
  createGetMessages(loadLocaleMessageCatalog, getLocale);
