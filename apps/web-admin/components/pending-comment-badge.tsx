import { formatCount } from "@publira/utils";

import { countPendingComments } from "#lib/comment";
import { getLocale, loadAdminMessages } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getTenantId } from "#lib/tenant-id";

/**
 * How many comments are waiting for approval, beside the moderation entry in
 * the navigation.
 *
 * Nothing is rendered when the queue is empty or when the count could not be
 * read: the badge exists to make a growing queue noticeable, and a "0" on
 * every screen is the opposite of that. A failed read is silent for the same
 * reason the header bell's is — the count is chrome, and the moderation screen
 * reports what is actually wrong when the operator opens it.
 *
 * The number carries its own accessible name, because "12" on its own tells a
 * screen reader nothing and an `aria-label` cannot stream in as a node.
 */
export const PendingCommentBadge = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result] = await Promise.all([
    countPendingComments(tenantId, locale),
    loadAdminMessages(locale),
  ]);

  const count = Math.max(0, result.pendingCount);
  const t = await getMessagesFor(locale);

  if (!result.ok || count === 0) {
    return null;
  }

  return (
    <span className="text-xs font-medium text-secondary tabular-nums">
      <span aria-hidden="true">{formatCount(count, { locale })}</span>
      <span className="sr-only">
        {t("admin.nav.comments_pending", { count })}
      </span>
    </span>
  );
};
