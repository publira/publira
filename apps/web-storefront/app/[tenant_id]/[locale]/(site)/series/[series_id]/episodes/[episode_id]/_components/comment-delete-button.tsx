import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";
import { UntilActionSucceeds } from "#components/until-action-succeeds";

import { withdrawEpisodeCommentAction } from "../_lib/comment-actions";

/**
 * Deletes one of the reader's own comments.
 *
 * The control disappears once the Action succeeds, the way unfollowing does:
 * the row it belonged to is gone from the next render, and leaving a button
 * behind would invite a second submission the API would answer `not found`.
 *
 * `aria-label` names the comment, since a reader can have several on one
 * episode.
 */
export const CommentDeleteButton = ({
  "aria-label": ariaLabel,
  commentId,
  episodePublicId,
  returnTo,
  tenantId,
}: {
  "aria-label": string;
  commentId: string;
  episodePublicId: string;
  returnTo: string;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={withdrawEpisodeCommentAction}
    className="grid justify-items-end gap-2"
  >
    <LocaleField />
    <input name="commentId" type="hidden" value={commentId} />
    <input name="episodePublicId" type="hidden" value={episodePublicId} />
    <input name="returnTo" type="hidden" value={returnTo} />
    <input name="tenantId" type="hidden" value={tenantId} />
    <UntilActionSucceeds>
      <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
        <ActionForm.Submit aria-label={ariaLabel} size="sm" variant="outline">
          <ActionForm.Idle>
            <Message message="storefront.episode.comments.delete" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="storefront.episode.comments.deleting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </UntilActionSucceeds>
  </ActionForm.Root>
);
