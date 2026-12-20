import type { Locale } from "@publira/i18n";
import type { MessageValues } from "@publira/intl";
import { createMessage } from "@publira/intl/server";

import { getMessages } from "#lib/get-messages";
import type { StorefrontMessageKey } from "#lib/messages";

export interface MessageProps {
  message: StorefrontMessageKey;
  values?: MessageValues;
}

/**
 * One catalog string.
 *
 * The locale is a root parameter here rather than a cookie, so resolving it
 * costs nothing; the `import()` of the catalog is what suspends. The caller
 * wraps this in the `<Suspense>` whose fallback stands in for that one string:
 *
 * ```tsx
 * <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
 *   <Message message="storefront.top.view_all" />
 * </Suspense>
 * ```
 */
export const Message = createMessage<StorefrontMessageKey, Locale>(getMessages);
