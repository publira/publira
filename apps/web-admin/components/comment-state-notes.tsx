import type { Locale } from "@publira/i18n";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime, MISSING_VALUE, parseInstant } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { CommentItem } from "#lib/comment-shared";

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
  const at = formatDateTime(comment.purgeDueAt, {
    fallback: MISSING_VALUE,
    locale,
    timeZone,
  });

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
                at: formatDateTime(comment.hiddenAt, {
                  fallback: MISSING_VALUE,
                  locale,
                  timeZone,
                }),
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
                at: formatDateTime(comment.withdrawnAt, {
                  fallback: MISSING_VALUE,
                  locale,
                  timeZone,
                }),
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
