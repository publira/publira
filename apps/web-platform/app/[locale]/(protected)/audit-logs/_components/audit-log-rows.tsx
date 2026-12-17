import type { Locale } from "@publira/i18n";
import { Badge } from "@publira/ui-components/badge";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { formatDateTime } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import type { PlatformAuditLogSummary } from "#lib/audit-logs";

import { AuditActionName } from "./audit-action-name";
import { ActorRoleCell, AuditLogReason } from "./audit-log-cells";
import { AuditLogTarget } from "./audit-log-target";

const getOutcomeTone = (
  outcome: string
): "destructive" | "info" | "muted" | "success" | "warning" => {
  switch (outcome) {
    case "success": {
      return "success";
    }

    case "failure":
    case "failed": {
      return "destructive";
    }

    case "pending": {
      return "warning";
    }

    case "": {
      return "muted";
    }

    default: {
      return "info";
    }
  }
};

interface AuditLogRowsProps {
  auditLogs: readonly PlatformAuditLogSummary[];
  locale: Locale;
  timeZone: string;
}

/**
 * One table row per entry on the page. An entry carries no ID and its time is
 * to the second, so entries of one action by one actor on one target in the
 * same second share every field the key reads; how many of them came before
 * tells them apart.
 */
export const AuditLogRows = ({
  auditLogs,
  locale,
  timeZone,
}: AuditLogRowsProps) => {
  const counts = new Map<string, number>();

  return auditLogs.map((log) => {
    const fingerprint = `${log.createdAt}-${log.actorUserPublicId}-${log.action}-${log.targetType}-${log.targetId}`;
    const count = counts.get(fingerprint) ?? 0;
    counts.set(fingerprint, count + 1);

    return (
      <Table.Row key={`${fingerprint}:${count}`}>
        <Table.Cell>
          {formatDateTime(log.createdAt, {
            fallback: "-",
            locale,
            timeZone,
          })}
        </Table.Cell>
        <Table.Cell>
          <div className="grid gap-1">
            {log.actorUserPublicId ? (
              <Link
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                href={`/operators/${log.actorUserPublicId}`}
              >
                {log.actorName || log.actorUserPublicId}
              </Link>
            ) : (
              <p className="text-sm">-</p>
            )}
            <p>
              <Badge tone="info">
                <ActorRoleCell locale={locale} role={log.actorRole} />
              </Badge>
            </p>
          </div>
        </Table.Cell>
        <Table.Cell>
          <div className="grid gap-1">
            <p className="font-medium">
              <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                <AuditActionName action={log.action} />
              </Suspense>
            </p>
            <p>
              <Badge tone={getOutcomeTone(log.outcome)}>
                {log.outcome || "unknown"}
              </Badge>
            </p>
          </div>
        </Table.Cell>
        <Table.Cell>
          <div className="grid gap-1">
            <AuditLogTarget log={log} />
            <AuditLogReason locale={locale} log={log} />
          </div>
        </Table.Cell>
      </Table.Row>
    );
  });
};
