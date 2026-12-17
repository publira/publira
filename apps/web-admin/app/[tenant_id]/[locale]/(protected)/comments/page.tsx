import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  isSignedInTenantAdmin,
  isSignedInTenantEditor,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { listCommentReports, listComments } from "#lib/comment";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { resolveSeriesEpisodeFilter } from "#lib/list-filter-target";
import { getLocale } from "#lib/locale";
import { buildQueryString } from "#lib/query-string";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { CommentFilterForm } from "./_components/comment-filter-form";
import { CommentManager } from "./_components/comment-manager";
import { CommentReportQueue } from "./_components/comment-report-queue";
import type { CommentReportStatusOption } from "./_components/comment-report-queue";
import { parseCommentFilters } from "./_lib/search-params";
import type { CommentFilters } from "./_lib/search-params";
import { COMMENT_REPORT_STATUSES } from "./comment-types";

type CommentsPageProps = PageProps<"/[tenant_id]/[locale]/comments">;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.comments.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

/** The three parts of the screen, in the geometry they arrive in. */
const CommentsSkeleton = () => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-48" />
      <Table.Skeleton rows={2} />
    </ConsoleSection.Root>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Table.Skeleton />
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);

/**
 * Query-only href that keeps every filter on the screen while the operator
 * walks the pages of one of its two lists.
 *
 * Both lists live on this URL, so each link carries the other one's state as
 * well: paging the comments would otherwise send the report queue back to its
 * first page, and switching the report state would drop the comment filters.
 */
const commentScreenQuery = (
  filters: CommentFilters,
  overrides: Partial<
    Pick<CommentFilters, "reportStatus" | "reportToken" | "token">
  > = {}
) =>
  buildQueryString({
    episode: filters.episode,
    report_status: overrides.reportStatus ?? filters.reportStatus,
    report_token: overrides.reportToken ?? filters.reportToken,
    series: filters.series,
    status: filters.status,
    token: overrides.token ?? filters.token,
  });

/**
 * Switching the report state drops that queue's own cursor: a token names a
 * row in the page it was issued for, so it means nothing once the state being
 * filtered has changed. The comment list keeps its own.
 */
const reportStatusOptions = (
  filters: CommentFilters
): CommentReportStatusOption[] =>
  ["" as const, ...COMMENT_REPORT_STATUSES].map((status) => ({
    href:
      commentScreenQuery(filters, { reportStatus: status, reportToken: "" }) ||
      "?",
    status,
  }));

const CommentsContent = async ({
  searchParams,
}: Pick<CommentsPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const filters = parseCommentFilters(sp);

  const target = await resolveSeriesEpisodeFilter({
    episode: filters.episode,
    series: filters.series,
  });

  const [listResult, reportResult, timeZone, canModerate, canViewReaders] =
    await Promise.all([
      listComments(tenantId, locale, {
        episodeId: target.episodeFilter.id,
        episodePublicId: target.episodeFilter.publicId,
        limit: DEFAULT_PAGE_SIZE,
        seriesId: target.seriesFilter.id,
        seriesPublicId: target.seriesFilter.publicId,
        status: filters.status,
        token: filters.token,
      }),
      listCommentReports(tenantId, locale, {
        limit: DEFAULT_PAGE_SIZE,
        status: filters.reportStatus,
        token: filters.reportToken,
      }),
      getTenantDisplayTimeZone(tenantId),
      isSignedInTenantEditor(tenantId),
      isSignedInTenantAdmin(tenantId),
    ]);

  await redirectToLoginIfSessionRejected(listResult);
  await redirectToLoginIfSessionRejected(reportResult);

  return (
    <ConsoleSection.Stack>
      {/*
        The reports come first because they are the work that arrived from
        outside the console: a reader flagged something, and nobody has looked
        at it yet.
      */}
      <CommentReportQueue
        canModerate={canModerate}
        listErrorMessage={reportResult.ok ? undefined : reportResult.message}
        locale={locale}
        nextHref={
          reportResult.nextToken
            ? commentScreenQuery(filters, {
                reportToken: reportResult.nextToken,
              })
            : undefined
        }
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={
          reportResult.previousToken
            ? commentScreenQuery(filters, {
                reportToken: reportResult.previousToken,
              })
            : undefined
        }
        reports={reportResult.reports}
        status={filters.reportStatus}
        statusOptions={reportStatusOptions(filters)}
        tenantId={tenantId}
        timeZone={timeZone}
      />
      <CommentFilterForm
        filters={filters}
        locale={locale}
        target={target}
        tenantId={tenantId}
        timeZone={timeZone}
      />
      <CommentManager
        canModerate={canModerate}
        canViewReaders={canViewReaders}
        comments={listResult.comments}
        listErrorMessage={listResult.ok ? undefined : listResult.message}
        locale={locale}
        nextHref={
          listResult.nextToken
            ? commentScreenQuery(filters, { token: listResult.nextToken })
            : undefined
        }
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={
          listResult.previousToken
            ? commentScreenQuery(filters, { token: listResult.previousToken })
            : undefined
        }
        tenantId={tenantId}
        timeZone={timeZone}
      />
    </ConsoleSection.Stack>
  );
};

const CommentsPage = ({ searchParams }: CommentsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.Title>
          <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
            <Message message="admin.comments.title" />
          </Suspense>
        </ConsolePage.Title>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="admin.comments.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.comments.list_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<CommentsSkeleton />}>
          <CommentsContent searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default CommentsPage;
