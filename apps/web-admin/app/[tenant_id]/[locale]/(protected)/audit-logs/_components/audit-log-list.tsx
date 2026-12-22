import type { Locale } from "@publira/i18n";
import * as EmptyState from "@publira/ui-components/empty-state";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type { AuditLogItem } from "#lib/audit";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";

import { AuditLogRows } from "./audit-log-rows";

type AuditLogListProps = CursorPageHrefs & {
  auditLogs: readonly AuditLogItem[];
  /** Whether a period, an action, or an actor narrowed the log. */
  filtered: boolean;
  locale: Locale;
  pageSize: number;
  timeZone: string;
};

const AuditLogListBody = ({
  auditLogs,
  filtered,
  hasPageLinks,
  itemLabel,
  locale,
  timeZone,
}: {
  auditLogs: readonly AuditLogItem[];
  filtered: boolean;
  hasPageLinks: boolean;
  itemLabel: string;
  locale: Locale;
  timeZone: string;
}) => {
  if (auditLogs.length === 0) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.audit.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              {filtered ? (
                <Message message="admin.audit.empty_filtered_description" />
              ) : (
                <Message message="admin.audit.empty_description" />
              )}
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Heading>
      </CursorPageEmptyState>
    );
  }

  return (
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head className="w-44">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.audit.columns.created_at" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.audit.columns.actor" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.audit.columns.action" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-32">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.audit.columns.outcome" />
            </Suspense>
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        <AuditLogRows
          auditLogs={auditLogs}
          locale={locale}
          timeZone={timeZone}
        />
      </Table.Body>
    </Table.Root>
  );
};

/** One page of the tenant's audit log, and the links to the pages around it. */
export const AuditLogList = async ({
  auditLogs,
  filtered,
  locale,
  nextHref,
  pageSize,
  previousHref,
  timeZone,
}: AuditLogListProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  return (
    <>
      <AuditLogListBody
        auditLogs={auditLogs}
        filtered={filtered}
        hasPageLinks={hasPageLinks}
        itemLabel={t("admin.audit.item_label")}
        locale={locale}
        timeZone={timeZone}
      />

      {auditLogs.length > 0 || hasPageLinks ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message
                message="admin.audit.pagination_description"
                values={{ count: pageSize }}
              />
            </Suspense>
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.audit.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </>
  );
};
