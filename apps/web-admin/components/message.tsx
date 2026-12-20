import type { Locale } from "@publira/i18n";
import { createMessage } from "@publira/intl/server";

import { getMessages } from "#lib/get-messages";
import type { AdminMessageKey } from "#lib/locale";

export type { AdminMessageKey } from "#lib/locale";

/**
 * One catalog string, resolved inside the caller's Suspense boundary. Every
 * boundary reads the same `[locale]` root parameter and the same cached
 * module, so the count of them costs a page nothing.
 */
export const Message = createMessage<AdminMessageKey, Locale>(getMessages);
