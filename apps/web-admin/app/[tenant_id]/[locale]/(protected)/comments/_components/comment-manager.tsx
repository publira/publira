import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, parseInstant } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CommentCreatorMark } from "#components/comment-creator-mark";
import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import { ReaderIcon } from "#components/reader-icon";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";

import type { CommentItem } from "../comment-types";
import { CommentActionButton } from "./comment-action-button";
import { CommentReasonDialog } from "./comment-reason-dialog";
import {
  commentStatusTone,
  CommentStatusMessage,
} from "./comment-status-label";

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

// Absolute API timestamp → tenant display zone. `formatDateTime` falls back to
// the raw value when it cannot be parsed, so only the empty case is special.
export const formatCommentDateTime = (
  value: string,
  locale: Locale,
  timeZone: string
): string => (value ? formatDateTime(value, { locale, timeZone }) : "—");

/**
 * Whole days between today and the purge deadline, counted in the tenant's
 * time zone.
 *
 * The zone is the tenant's rather than UTC for the same reason the timestamps
 * beside it are: "two days left" has to mean two of the days the operator is
 * living through. `null` is a deadline that could not be parsed, which is
 * reported as the bare date instead of as a wrong number.
 */
const daysUntilPurge = (
  purgeDueAt: string,
  timeZone: string
): number | null => {
  const due = parseInstant(purgeDueAt);

  if (!due) {
    return null;
  }

  const today = Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate();
  const deadline = due.toZonedDateTimeISO(timeZone).toPlainDate();

  return today.until(deadline, { largestUnit: "day" }).days;
};

/**
 * What a withdrawn comment says about the clock it is on.
 *
 * A deadline already passed, or one that could not be read, is a sentence of
 * its own rather than a count of days.
 */
const PurgeNotice = ({
  comment,
  locale,
  timeZone,
}: {
  comment: CommentItem;
  locale: Locale;
  timeZone: string;
}) => {
  const at = formatCommentDateTime(comment.purgeDueAt, locale, timeZone);
  const days = daysUntilPurge(comment.purgeDueAt, timeZone);

  if (days === null || days <= 0) {
    return <Message message="admin.comments.purge_due_now" values={{ at }} />;
  }

  return (
    <Message message="admin.comments.purge_due_days" values={{ at, days }} />
  );
};

/**
 * The sentences under a comment's state chip.
 *
 * A removal is the case that needs them: staff have to know whether they or
 * the report threshold took the comment down, and that the author still reads
 * it exactly as it was — otherwise being quoted their own removed comment
 * looks like the removal failed.
 */
export const CommentStateNotes = ({
  comment,
  locale,
  timeZone,
}: {
  comment: CommentItem;
  locale: Locale;
  timeZone: string;
}) => {
  if (comment.status === "hidden") {
    return (
      <>
        <span className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
            {comment.hiddenReason === "auto_reports" ? (
              <Message message="admin.comments.hidden_by_reports" />
            ) : (
              <Message message="admin.comments.hidden_by_staff" />
            )}
          </Suspense>
        </span>
        <span className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="admin.comments.hidden_author_notice" />
          </Suspense>
        </span>
        <span className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message
              message="admin.comments.hidden_at"
              values={{
                at: formatCommentDateTime(comment.hiddenAt, locale, timeZone),
              }}
            />
          </Suspense>
        </span>
      </>
    );
  }

  if (comment.status === "withdrawn") {
    return (
      <>
        <span className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message
              message="admin.comments.withdrawn_by_author"
              values={{
                at: formatCommentDateTime(
                  comment.withdrawnAt,
                  locale,
                  timeZone
                ),
              }}
            />
          </Suspense>
        </span>
        <span className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-3 w-56" />}>
            <PurgeNotice
              comment={comment}
              locale={locale}
              timeZone={timeZone}
            />
          </Suspense>
        </span>
      </>
    );
  }

  return null;
};

/**
 * The controls one comment offers, which follow from the state it is in.
 *
 * Only a pending comment can be approved and only a removed one restored, so
 * an unavailable transition is absent rather than disabled: the API answers
 * `failed_precondition` for it, and a button that can only fail is not a
 * control. A purge is offered in every state — that is the point of it.
 */
export const CommentRowActions = ({
  comment,
  tenantId,
}: {
  comment: CommentItem;
  tenantId: string;
}) => (
  <div className="grid gap-2">
    {comment.status === "pending" ? (
      <CommentActionButton
        action="approve"
        commentId={comment.id}
        tenantId={tenantId}
      />
    ) : null}
    {comment.status === "hidden" ? (
      <CommentActionButton
        action="restore"
        commentId={comment.id}
        tenantId={tenantId}
      />
    ) : null}
    {comment.status === "pending" || comment.status === "published" ? (
      <CommentReasonDialog
        action="hide"
        commentId={comment.id}
        tenantId={tenantId}
      />
    ) : null}
    <CommentReasonDialog
      action="purge"
      commentId={comment.id}
      tenantId={tenantId}
    />
  </div>
);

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
              {formatCommentDateTime(comment.createdAt, locale, timeZone)}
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
