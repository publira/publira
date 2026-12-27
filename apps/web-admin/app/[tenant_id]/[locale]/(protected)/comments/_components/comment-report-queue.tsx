import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import { LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CommentActionButton } from "#components/comment-action-button";
import { CommentCreatorMark } from "#components/comment-creator-mark";
import { CommentReasonDialog } from "#components/comment-reason-dialog";
import {
  CommentStatusMessage,
  commentStatusTone,
} from "#components/comment-status-label";
import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type {
  CommentReportItem,
  CommentReportStatus,
} from "#lib/comment-shared";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";

import { CommentReportDecisionButton } from "./comment-report-decision-button";
import {
  CommentReportReasonMessage,
  CommentReportStatusMessage,
  commentReportStatusTone,
} from "./comment-report-labels";

/**
 * One state the queue can be narrowed to, and where the link that does it
 * points. `""` is every state, which is how the decisions already made are read
 * back beside the reports still waiting.
 */
export interface CommentReportStatusOption {
  href: string;
  status: CommentReportStatus | "";
}

type CommentReportQueueProps = CursorPageHrefs & {
  /**
   * Whether the operator may decide a report and moderate the comment behind
   * it. A tenant auditor may not, and is shown the queue without either.
   */
  canModerate: boolean;
  listErrorMessage?: string;
  /** For the timestamps and the two strings that have to be attributes. */
  locale: Locale;
  pageSize: number;
  reports: CommentReportItem[];
  /** The state being shown, so the filter marks the link that is current. */
  status: string;
  statusOptions: readonly CommentReportStatusOption[];
  tenantId: string;
  timeZone: string;
};

/**
 * The state filter, written as links rather than as a `method="GET"` form.
 *
 * The screen carries two lists with query parameters of their own, and such a
 * form serializes only its own fields: submitting one would drop the other
 * list's filters and cursor from the URL. A link carries the whole query it
 * was built with, so switching the report state leaves the comment list where
 * the operator had it.
 */
const CommentReportStatusFilter = ({
  "aria-label": ariaLabel,
  status,
  statusOptions,
}: {
  "aria-label": string;
  status: string;
  statusOptions: readonly CommentReportStatusOption[];
}) => (
  <nav aria-label={ariaLabel} className="flex flex-wrap gap-2">
    {statusOptions.map((option) => (
      <Suspense
        fallback={<SkeletonButton className="w-26" size="sm" />}
        key={option.status || "all"}
      >
        <LinkButton
          href={option.href}
          size="sm"
          variant={option.status === status ? "default" : "outline"}
        >
          {option.status === "" ? (
            <Message message="admin.comments.reports.filter_all" />
          ) : (
            <CommentReportStatusMessage status={option.status} />
          )}
        </LinkButton>
      </Suspense>
    ))}
  </nav>
);

/**
 * The removal controls one reported comment offers.
 *
 * They are the comment list's own, on the row that made staff look at the
 * comment in the first place: a moderator who agrees with a report should not
 * have to find the same comment on a second screen to act on it. Which ones
 * appear follows from the comment's state, exactly as it does there.
 */
const ReportedCommentActions = ({
  report,
  tenantId,
}: {
  report: CommentReportItem;
  tenantId: string;
}) => (
  <div className="grid gap-2">
    {report.comment.status === "hidden" ? (
      <CommentActionButton
        action="restore"
        commentId={report.comment.id}
        tenantId={tenantId}
      />
    ) : null}
    {report.comment.status === "pending" ||
    report.comment.status === "published" ? (
      <CommentReasonDialog
        action="hide"
        commentId={report.comment.id}
        tenantId={tenantId}
      />
    ) : null}
    <CommentReasonDialog
      action="purge"
      commentId={report.comment.id}
      tenantId={tenantId}
    />
  </div>
);

/**
 * What the comment's own state says to someone working the report.
 *
 * The removal the threshold made is the case that needs it: staff are
 * reviewing a decision nobody made by hand, and deciding the reports is not
 * what puts the comment back.
 */
const ReportedCommentNotes = ({ report }: { report: CommentReportItem }) => {
  if (report.comment.status !== "hidden") {
    return null;
  }

  return (
    <>
      <span className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
          {report.comment.hiddenReason === "auto_reports" ? (
            <Message message="admin.comments.hidden_by_reports" />
          ) : (
            <Message message="admin.comments.hidden_by_staff" />
          )}
        </Suspense>
      </span>
      <span className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-3 w-72" />}>
          <Message message="admin.comments.reports.removal_stands" />
        </Suspense>
      </span>
    </>
  );
};

/** One report: what the reader picked, what they wrote, and who they are. */
const ReportSummary = ({
  locale,
  report,
  timeZone,
}: {
  locale: Locale;
  report: CommentReportItem;
  timeZone: string;
}) => (
  <div className="grid gap-1">
    <StatusChip status={commentReportStatusTone(report.status)}>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <CommentReportStatusMessage status={report.status} />
      </Suspense>
    </StatusChip>
    <span className="font-medium">
      <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
        <CommentReportReasonMessage reason={report.reason} />
      </Suspense>
    </span>
    {report.note ? (
      <p className="text-xs whitespace-pre-wrap text-muted-foreground">
        {report.note}
      </p>
    ) : null}
    <span className="text-xs text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-3 w-56" />}>
        <Message
          message="admin.comments.reports.reported_by"
          values={{
            at: formatDateTime(report.createdAt, {
              fallback: MISSING_VALUE,
              locale,
              timeZone,
            }),
            reporter: report.reporterName || report.reporterPublicId,
          }}
        />
      </Suspense>
    </span>
    {report.resolvedAt ? (
      <span className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
          <Message
            message="admin.comments.reports.decided_at"
            values={{
              at: formatDateTime(report.resolvedAt, {
                fallback: MISSING_VALUE,
                locale,
                timeZone,
              }),
            }}
          />
        </Suspense>
      </span>
    ) : null}
  </div>
);

/** The reported comment in the state it is actually in. */
const ReportedComment = ({ report }: { report: CommentReportItem }) => (
  <div className="grid gap-1">
    <p className="text-sm whitespace-pre-wrap">{report.comment.body}</p>
    <div className="flex flex-wrap items-center gap-2">
      <StatusChip status={commentStatusTone(report.comment.status)}>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <CommentStatusMessage status={report.comment.status} />
        </Suspense>
      </StatusChip>
      <span className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-3 w-32" />}>
          <Message
            message="admin.comments.reports.open_count"
            values={{ count: report.comment.openReportCount }}
          />
        </Suspense>
      </span>
    </div>
    <span className="text-xs text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
        <Message
          message="admin.comments.reports.written_by"
          values={{
            author: report.comment.authorName || report.comment.authorPublicId,
          }}
        />
      </Suspense>
    </span>
    <CommentCreatorMark creator={report.comment.creator} />
    <ReportedCommentNotes report={report} />
  </div>
);

const CommentReportListBody = ({
  canModerate,
  hasPageLinks,
  itemLabel,
  listErrorMessage,
  locale,
  reports,
  tenantId,
  timeZone,
}: {
  canModerate: boolean;
  hasPageLinks: boolean;
  itemLabel: string;
  listErrorMessage?: string;
  locale: Locale;
  reports: CommentReportItem[];
  tenantId: string;
  timeZone: string;
}) => {
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.comments.reports.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (reports.length === 0) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.comments.reports.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.comments.reports.empty_description" />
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
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.comments.reports.columns.report" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.comments.reports.columns.comment" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.comments.reports.columns.episode" />
            </Suspense>
          </Table.Head>
          {canModerate ? (
            <>
              <Table.Head className="w-40">
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.comments.reports.columns.decision" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-36">
                <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                  <Message message="admin.comments.reports.columns.comment_actions" />
                </Suspense>
              </Table.Head>
            </>
          ) : null}
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {reports.map((report) => (
          <Table.Row key={report.reportId}>
            <Table.Cell>
              <ReportSummary
                locale={locale}
                report={report}
                timeZone={timeZone}
              />
            </Table.Cell>
            <Table.Cell>
              <ReportedComment report={report} />
            </Table.Cell>
            <Table.Cell>
              <div className="grid gap-0.5">
                <Link
                  className="font-medium underline-offset-4 hover:underline"
                  href={encodePath(
                    "series",
                    report.comment.seriesPublicId,
                    "episodes",
                    report.comment.episodePublicId
                  )}
                >
                  {report.comment.episodeTitle ||
                    report.comment.episodePublicId}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {report.comment.seriesTitle || report.comment.seriesPublicId}
                </span>
              </div>
            </Table.Cell>
            {canModerate ? (
              <>
                <Table.Cell>
                  {report.status === "open" ? (
                    <div className="grid gap-2">
                      <CommentReportDecisionButton
                        reportId={report.reportId}
                        resolution="resolved"
                        tenantId={tenantId}
                      />
                      <CommentReportDecisionButton
                        reportId={report.reportId}
                        resolution="rejected"
                        tenantId={tenantId}
                      />
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-24" />}
                      >
                        <Message message="admin.comments.reports.already_done" />
                      </Suspense>
                    </span>
                  )}
                </Table.Cell>
                <Table.Cell>
                  <ReportedCommentActions report={report} tenantId={tenantId} />
                </Table.Cell>
              </>
            ) : null}
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

export const CommentReportQueue = async ({
  canModerate,
  listErrorMessage,
  locale,
  nextHref,
  pageSize,
  previousHref,
  reports,
  status,
  statusOptions,
  tenantId,
  timeZone,
}: CommentReportQueueProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  const showPagination =
    !listErrorMessage && (reports.length > 0 || hasPageLinks);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.comments.reports.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
              <Message message="admin.comments.reports.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          {/* An `aria-label` cannot be a node, so it is resolved as a string. */}
          <CommentReportStatusFilter
            aria-label={t("admin.comments.reports.filter_aria")}
            status={status}
            statusOptions={statusOptions}
          />
        </ConsoleSection.Actions>
      </ConsoleSection.Header>

      <CommentReportListBody
        canModerate={canModerate}
        hasPageLinks={hasPageLinks}
        // Interpolated into another message, so this one has to be a string.
        itemLabel={t("admin.comments.reports.item_label")}
        listErrorMessage={listErrorMessage}
        locale={locale}
        reports={reports}
        tenantId={tenantId}
        timeZone={timeZone}
      />

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message
                message="admin.comments.reports.pagination_description"
                values={{ count: pageSize }}
              />
            </Suspense>
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.comments.reports.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
