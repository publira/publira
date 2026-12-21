import type { Locale } from "@publira/i18n";
import { createMessage } from "@publira/intl/server";

import { getMessages } from "#lib/get-messages";
import type { AdminMessageKey } from "#lib/locale";

export type { AdminMessageKey } from "#lib/locale";

/**
 * One catalog string, resolved inside the caller's Suspense boundary, whose
 * fallback stands in for that one string.
 *
 * The label of a button or a link is the exception: its boundary goes around
 * the whole control, with a skeleton of the control's size as the fallback, so
 * a control is never rendered without its label. A button with no label can
 * still be pressed by someone who cannot tell what it does, and a link with
 * none followed to a destination nobody chose:
 *
 * ```tsx
 * <Suspense fallback={<SkeletonButton className="w-24" />}>
 *   <ActionForm.Submit>
 *     <Message message="admin.settings.save" />
 *   </ActionForm.Submit>
 * </Suspense>
 * ```
 *
 * A text link falls back to a `SkeletonLine` in place of the whole link.
 *
 * Every boundary reads the same `[locale]` root parameter and the same cached
 * module, so the count of them costs a page nothing.
 */
export const Message = createMessage<AdminMessageKey, Locale>(getMessages);
