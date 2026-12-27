import { CommentActionButton } from "#components/comment-action-button";
import { CommentReasonDialog } from "#components/comment-reason-dialog";
import type { CommentItem } from "#lib/comment-shared";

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
