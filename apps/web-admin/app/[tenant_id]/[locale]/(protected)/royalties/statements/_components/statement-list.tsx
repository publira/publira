import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import {
  formatDateTime,
  formatPlainYearMonth,
  MISSING_VALUE,
} from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";
import { formatTenantAmount } from "#lib/price";
import type { RoyaltyStatementSummary } from "#lib/royalties";
import { royaltyStatementCsvPath } from "#lib/royalty-period";

type StatementListProps = CursorPageHrefs & {
  listErrorMessage?: string;
  locale: Locale;
  pageSize: number;
  statements: RoyaltyStatementSummary[];
  timeZone: string;
};

/** The closed months, newest first, each linking to its statement. */
export const StatementList = async ({
  listErrorMessage,
  locale,
  nextHref,
  pageSize,
  previousHref,
  statements,
  timeZone,
}: StatementListProps) => {
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.royalties.statements.section_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });
  // Statements closed before statements carried tax, and those of a tenant
  // that never set a rate, state neither, and keep the columns they had.
  const withTax = statements.some((statement) => statement.totals.tax !== null);

  const withWithholding = statements.some(
    (statement) => statement.totals.withholding !== null
  );

  return (
    <ConsoleSection.Root>
      {statements.length === 0 ? (
        <CursorPageEmptyState
          hasPageLinks={hasPageLinks}
          itemLabel={t("admin.royalties.statements.item_label")}
        >
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.royalties.statements.empty_title" />
              </Suspense>
            </EmptyState.Title>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.royalties.statements.empty_description" />
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Heading>
        </CursorPageEmptyState>
      ) : (
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.royalties.statements.columns.period" />
                </Suspense>
              </Table.Head>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.royalties.statements.columns.closed_at" />
                </Suspense>
              </Table.Head>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.royalties.statements.columns.closed_by" />
                </Suspense>
              </Table.Head>
              <Table.Head className="text-right">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.royalties.statements.columns.gross" />
                </Suspense>
              </Table.Head>
              <Table.Head className="text-right">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.royalties.statements.columns.refunded" />
                </Suspense>
              </Table.Head>
              <Table.Head className="text-right">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.royalties.statements.columns.adjustment" />
                </Suspense>
              </Table.Head>
              <Table.Head className="text-right">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.royalties.statements.columns.payout" />
                </Suspense>
              </Table.Head>
              {withTax ? (
                <Table.Head className="text-right">
                  <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                    <Message message="admin.royalties.statements.columns.tax" />
                  </Suspense>
                </Table.Head>
              ) : null}
              {withWithholding ? (
                <Table.Head className="text-right">
                  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                    <Message message="admin.royalties.statements.columns.withholding" />
                  </Suspense>
                </Table.Head>
              ) : null}
              <Table.Head className="text-right">
                <Suspense fallback={<SkeletonLine className="h-4 w-8" />}>
                  <Message message="admin.royalties.statements.columns.export" />
                </Suspense>
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {statements.map((statement) => (
              <Table.Row key={statement.period}>
                <Table.Cell className="font-medium">
                  <Link
                    className="underline-offset-4 hover:underline"
                    href={`/royalties/statements/${statement.period}`}
                  >
                    {formatPlainYearMonth(statement.period, { locale })}
                  </Link>
                </Table.Cell>
                <Table.Cell>
                  {formatDateTime(statement.closedAt, {
                    fallback: MISSING_VALUE,
                    locale,
                    timeZone,
                  })}
                </Table.Cell>
                <Table.Cell>
                  {statement.closedByUserName || (
                    <Message message="admin.royalties.statements.closed_by_none" />
                  )}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {formatTenantAmount(statement.totals.gross, {
                    currency: statement.currency,
                    locale,
                  })}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {formatTenantAmount(statement.totals.refunded, {
                    currency: statement.currency,
                    locale,
                  })}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {formatTenantAmount(statement.totals.adjustment, {
                    currency: statement.currency,
                    locale,
                  })}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {formatTenantAmount(statement.totals.payout, {
                    currency: statement.currency,
                    locale,
                  })}
                </Table.Cell>
                {withTax ? (
                  <Table.Cell className="text-right">
                    {statement.totals.tax === null ? (
                      <Message message="admin.royalties.lines.no_tax_rate" />
                    ) : (
                      formatTenantAmount(statement.totals.tax, {
                        currency: statement.currency,
                        locale,
                      })
                    )}
                  </Table.Cell>
                ) : null}
                {withWithholding ? (
                  <Table.Cell className="text-right">
                    {statement.totals.withholding === null ? (
                      <Message message="admin.royalties.lines.no_tax_rate" />
                    ) : (
                      formatTenantAmount(statement.totals.withholding, {
                        currency: statement.currency,
                        locale,
                      })
                    )}
                  </Table.Cell>
                ) : null}
                <Table.Cell className="text-right">
                  <LinkButton
                    aria-label={t("admin.royalties.export.row_label", {
                      period: formatPlainYearMonth(statement.period, {
                        locale,
                      }),
                    })}
                    href={royaltyStatementCsvPath(statement.period)}
                    size="sm"
                    variant="outline"
                  >
                    <Message message="admin.royalties.export.button" />
                  </LinkButton>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      )}

      {statements.length > 0 || hasPageLinks ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <Message
                message="admin.royalties.statements.pagination_description"
                values={{ count: pageSize }}
              />
            </Suspense>
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.royalties.statements.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
