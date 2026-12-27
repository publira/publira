import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { Suspense, useId } from "react";

import { CommentMovedToast } from "#components/comment-moved-toast";
import { CommentReasonDialogRoot } from "#components/comment-reason-dialog-root";
import { CommentReasonInput } from "#components/comment-reason-input";
import { CommentReasonRefusal } from "#components/comment-reason-refusal";
import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";
import { hideCommentAction, purgeCommentAction } from "#lib/comment-actions";

/**
 * The two moderation actions that take a written reason.
 *
 * A removal is what a tenant may later have to give its author a statement of
 * reasons for, and a purge leaves the audit entry as the only record that the
 * comment ever existed — so the API requires the reason there and merely
 * records it here.
 */
export type ReasonCommentAction = "hide" | "purge";

interface CommentReasonDialogProps {
  action: ReasonCommentAction;
  commentId: string;
  tenantId: string;
}

export const CommentReasonDialog = ({
  action,
  commentId,
  tenantId,
}: CommentReasonDialogProps) => {
  // The comments screen shows a reported comment in the report queue and in
  // the list, so the comment's id alone would name two forms.
  const formId = useId();

  return (
    // The form wraps the dialog rather than sitting in its popup, and the
    // reason field joins it through `form=`, so the row's button, its message,
    // and the toasts outlast the popup, which closes once the Action settles.
    <ActionForm.Root
      action={action === "hide" ? hideCommentAction : purgeCommentAction}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="comment_id" type="hidden" value={commentId} />
      <SettledToast />
      <CommentMovedToast />
      <ActionForm.Fieldset className="grid">
        <CommentReasonDialogRoot>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <Dialog.Trigger
              render={
                <Button
                  size="sm"
                  type="button"
                  variant={action === "purge" ? "destructive" : "outline"}
                />
              }
            >
              {action === "hide" ? (
                <>
                  <ActionForm.Idle>
                    <Message message="admin.comments.hide" />
                  </ActionForm.Idle>
                  <ActionForm.Pending>
                    <Message message="admin.comments.hiding" />
                  </ActionForm.Pending>
                </>
              ) : (
                <>
                  <ActionForm.Idle>
                    <Message message="admin.comments.purge" />
                  </ActionForm.Idle>
                  <ActionForm.Pending>
                    <Message message="admin.comments.purging" />
                  </ActionForm.Pending>
                </>
              )}
            </Dialog.Trigger>
          </Suspense>
          <Dialog.Portal>
            <Dialog.Backdrop />
            <Dialog.Viewport>
              <Dialog.Popup>
                <Dialog.Header>
                  <Dialog.Title className="text-lg font-semibold">
                    <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                      {action === "hide" ? (
                        <Message message="admin.comments.hide_confirm_title" />
                      ) : (
                        <Message message="admin.comments.purge_confirm_title" />
                      )}
                    </Suspense>
                  </Dialog.Title>
                  <Dialog.Description className="text-sm text-muted-foreground">
                    <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                      {action === "hide" ? (
                        <Message message="admin.comments.hide_confirm_description" />
                      ) : (
                        <Message message="admin.comments.purge_confirm_description" />
                      )}
                    </Suspense>
                  </Dialog.Description>
                </Dialog.Header>

                <Field.Root className="mt-4">
                  <Field.Label required={action === "purge"}>
                    <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                      {action === "hide" ? (
                        <Message message="admin.comments.reason_optional" />
                      ) : (
                        <Message message="admin.comments.reason_required" />
                      )}
                    </Suspense>
                  </Field.Label>
                  <Field.Content>
                    <Suspense fallback={<Skeleton className="h-24 w-full" />}>
                      <CommentReasonInput
                        formId={formId}
                        required={action === "purge"}
                      />
                    </Suspense>
                  </Field.Content>
                </Field.Root>

                <CommentReasonRefusal />

                <Dialog.Footer>
                  <Suspense fallback={<SkeletonButton className="w-20" />}>
                    <Dialog.Close
                      render={<Button type="button" variant="outline" />}
                    >
                      <Message message="admin.common.cancel" />
                    </Dialog.Close>
                  </Suspense>
                  <Suspense fallback={<SkeletonButton className="w-20" />}>
                    <ActionForm.Submit
                      form={formId}
                      variant={action === "purge" ? "destructive" : "default"}
                    >
                      {action === "hide" ? (
                        <>
                          <ActionForm.Idle>
                            <Message message="admin.comments.hide_confirm_action" />
                          </ActionForm.Idle>
                          <ActionForm.Pending>
                            <Message message="admin.comments.hiding" />
                          </ActionForm.Pending>
                        </>
                      ) : (
                        <>
                          <ActionForm.Idle>
                            <Message message="admin.comments.purge_confirm_action" />
                          </ActionForm.Idle>
                          <ActionForm.Pending>
                            <Message message="admin.comments.purging" />
                          </ActionForm.Pending>
                        </>
                      )}
                    </ActionForm.Submit>
                  </Suspense>
                </Dialog.Footer>
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </CommentReasonDialogRoot>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
