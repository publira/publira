import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CommentCreatorMark } from "#components/comment-creator-mark";
import { CommentRowActions } from "#components/comment-row-actions";
import { CommentStateNotes } from "#components/comment-state-notes";
import {
  commentStatusTone,
  CommentStatusMessage,
} from "#components/comment-status-label";
import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import { ReaderIcon } from "#components/reader-icon";
import type { CommentItem } from "#lib/comment-shared";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";

type CommentManagerProps = CursorPageHrefs & {
  /**
   * Whether the operator may moderate comments, which decides whether each row
   * offers the moderation actions. A tenant auditor may not.
   */
  canModerate: boolean;
  /**
   * Whether the operator may open a reader's account, which only a tenant admin
   * may. Anyone else is shown the reader's name without a link to it.
   */
  canViewReaders: boolean;
  comments: CommentItem[];
  listErrorMessage?: string;
  locale: Locale;
  pageSize: number;
  tenantId: string;
  timeZone: string;
};

const CommentListBody = ({
  canModerate,
  canViewReaders,
  comments,
  hasPageLinks,
  itemLabel,
  listErrorMessage,
  locale,
  tenantId,
  timeZone,
}: {
  canModerate: boolean;
  canViewReaders: boolean;
  comments: CommentItem[];
  hasPageLinks: boolean;
  itemLabel: string;
  listErrorMessage?: string;
  locale: Locale;
  tenantId: string;
  timeZone: string;
}) => {
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.comments.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (comments.length === 0) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.comments.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.comments.empty_description" />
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
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.columns.status" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.columns.comment" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-48">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.columns.author" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-56">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.columns.episode" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-44">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.columns.created_at" />
            </Suspense>
          </Table.Head>
          {canModerate ? (
            <Table.Head className="w-36">
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.comments.columns.actions" />
              </Suspense>
            </Table.Head>
          ) : null}
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {comments.map((comment) => (
          <Table.Row key={comment.id}>
            <Table.Cell>
              <div className="grid gap-1">
                <StatusChip status={commentStatusTone(comment.status)}>
                  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                    <CommentStatusMessage status={comment.status} />
                  </Suspense>
                </StatusChip>
                <CommentStateNotes
                  comment={comment}
                  locale={locale}
                  timeZone={timeZone}
                />
              </div>
            </Table.Cell>
            <Table.Cell>
              <p className="text-sm whitespace-pre-wrap">{comment.body}</p>
            </Table.Cell>
            <Table.Cell>
              <div className="flex min-w-0 items-start gap-2">
                {/* The name beside it says whose icon it is. */}
                <ReaderIcon alt="" icon={comment.authorIcon} size={32} />
                <div className="grid min-w-0 gap-0.5">
                  {comment.authorIsStaff || !canViewReaders ? (
                    <span className="font-medium">
                      {comment.authorName || comment.authorPublicId}
                    </span>
                  ) : (
                    <Link
                      className="font-medium underline-offset-4 hover:underline"
                      href={encodePath("readers", comment.authorPublicId)}
                    >
                      {comment.authorName || comment.authorPublicId}
                    </Link>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {comment.authorPublicId}
                  </span>
                  <CommentCreatorMark creator={comment.creator} />
                </div>
              </div>
            </Table.Cell>
            <Table.Cell>
              <div className="grid gap-0.5">
                <Link
                  className="font-medium underline-offset-4 hover:underline"
                  href={encodePath(
                    "series",
                    comment.seriesPublicId,
                    "episodes",
                    comment.episodePublicId
                  )}
                >
                  {comment.episodeTitle || comment.episodePublicId}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {comment.seriesTitle || comment.seriesPublicId}
                </span>
              </div>
            </Table.Cell>
            <Table.Cell>
              {formatDateTime(comment.createdAt, {
                fallback: MISSING_VALUE,
                locale,
                timeZone,
              })}
            </Table.Cell>
            {canModerate ? (
              <Table.Cell>
                <CommentRowActions comment={comment} tenantId={tenantId} />
              </Table.Cell>
            ) : null}
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

export const CommentManager = async ({
  canModerate,
  canViewReaders,
  comments,
  listErrorMessage,
  locale,
  nextHref,
  pageSize,
  previousHref,
  tenantId,
  timeZone,
}: CommentManagerProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  const showPagination =
    !listErrorMessage && (comments.length > 0 || hasPageLinks);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.list_title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.comments.list_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      <CommentListBody
        canModerate={canModerate}
        canViewReaders={canViewReaders}
        comments={comments}
        hasPageLinks={hasPageLinks}
        // Interpolated into another message, so this one has to be a string.
        itemLabel={t("admin.comments.item_label")}
        listErrorMessage={listErrorMessage}
        locale={locale}
        tenantId={tenantId}
        timeZone={timeZone}
      />

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.comments.pagination_description", {
              count: pageSize,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.comments.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
