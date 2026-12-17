import type { Locale } from "@publira/i18n";
import * as Table from "@publira/ui-components/table";

import type { AuditLogItem } from "#lib/audit";

import {
  AuditLogActionCell,
  AuditLogActorCell,
  AuditLogDateCell,
  AuditLogOutcomeCell,
} from "./audit-log-cells";

interface AuditLogRowsProps {
  auditLogs: readonly AuditLogItem[];
  locale: Locale;
  timeZone: string;
}

/**
 * One table row per entry on the page. An entry carries no ID, and its time is
 * to the second: uploading several page images records one entry per image,
 * by the same actor on the same episode, and entries filed under API keys have
 * no actor public ID at all. Entries that share every field the key reads are
 * told apart by how many of them came before.
 */
export const AuditLogRows = ({
  auditLogs,
  locale,
  timeZone,
}: AuditLogRowsProps) => {
  const counts = new Map<string, number>();

  return auditLogs.map((item) => {
    const fingerprint = `${item.createdAt}-${item.actorUserPublicId}-${item.action}-${item.targetId}`;
    const count = counts.get(fingerprint) ?? 0;
    counts.set(fingerprint, count + 1);

    return (
      <Table.Row key={`${fingerprint}:${count}`}>
        <AuditLogDateCell
          createdAt={item.createdAt}
          locale={locale}
          timeZone={timeZone}
        />
        <AuditLogActorCell
          actorApiKeyPrefix={item.actorApiKeyPrefix}
          actorName={item.actorName}
          actorRole={item.actorRole}
          actorUserPublicId={item.actorUserPublicId}
          locale={locale}
        />
        <AuditLogActionCell
          action={item.action}
          locale={locale}
          reason={item.reason}
          targetId={item.targetId}
          targetType={item.targetType}
        />
        <AuditLogOutcomeCell locale={locale} outcome={item.outcome} />
      </Table.Row>
    );
  });
};
