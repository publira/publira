import { smtpTestFailureMessage } from "@publira/api-client/error-messages";
import type { Locale } from "@publira/i18n";

import { getActorRoleLabel } from "#lib/audit-log-labels";
import type { PlatformAuditLogSummary } from "#lib/audit-logs";
import { searchTestFailureMessage } from "#lib/search-settings";
import { storageTestFailureMessage } from "#lib/storage-settings";

/**
 * The actor's role, as an async component: it is a string the catalog
 * resolves, and a row rendered inside `.map()` cannot await.
 */
export const ActorRoleCell = async ({
  locale,
  role,
}: {
  locale: Locale;
  role: string;
}) => await getActorRoleLabel(role, locale);

const auditLogReason = async (
  log: PlatformAuditLogSummary,
  locale: Locale
): Promise<string> => {
  if (log.action === "platform_smtp_test_email_sent") {
    return smtpTestFailureMessage(log.reason, locale) ?? log.reason;
  }

  if (log.action === "platform_search_connection_tested") {
    return (await searchTestFailureMessage(log.reason, locale)) ?? log.reason;
  }

  if (log.action === "platform_storage_connection_tested") {
    return (await storageTestFailureMessage(log.reason, locale)) ?? log.reason;
  }

  return log.reason;
};

/**
 * The recorded reason, worded where the console knows it. An async component
 * for the same reason as {@link ActorRoleCell}.
 */
export const AuditLogReason = async ({
  locale,
  log,
}: {
  locale: Locale;
  log: PlatformAuditLogSummary;
}) => {
  const reason = await auditLogReason(log, locale);

  return reason ? (
    <p className="text-xs text-muted-foreground">{reason}</p>
  ) : null;
};
