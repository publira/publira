import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";

import { deleteCreatorRoleAction } from "../_lib/actions";

interface CreatorRoleDeleteButtonProps {
  id: string;
  name: string;
  tenantId: string;
}

/**
 * Removes one role, once the editor has confirmed it.
 *
 * A refusal is the interesting outcome rather than the exception: a role that
 * a series or an episode is still credited in cannot be deleted, and the
 * message saying so is what sends the editor to re-credit them. The row
 * leaves the list with the button in it, so success is a toast.
 */
export const CreatorRoleDeleteButton = ({
  id,
  name,
  tenantId,
}: CreatorRoleDeleteButtonProps) => {
  const formId = `delete-creator-role-${id}`;

  return (
    <ActionForm.Root
      action={deleteCreatorRoleAction}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="creator_role_id" type="hidden" value={id} />
      <SettledToast />
      <ActionForm.Fieldset className="grid">
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <ConfirmDialog.Trigger
              render={<Button size="sm" type="button" variant="destructive" />}
            >
              <ActionForm.Idle>
                <Message message="admin.creator_roles.delete_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.creator_roles.deleting" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>
              <ConfirmDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                  <Message message="admin.creator_roles.delete_confirm_title" />
                </Suspense>
              </ConfirmDialog.Title>
              <ConfirmDialog.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message
                    message="admin.creator_roles.delete_confirm_description"
                    values={{ name }}
                  />
                </Suspense>
              </ConfirmDialog.Description>
            </ConfirmDialog.Header>
            <ConfirmDialog.Footer>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Cancel>
                  <Message message="admin.common.cancel" />
                </ConfirmDialog.Cancel>
              </Suspense>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Action form={formId}>
                  <Message message="admin.creator_roles.delete_confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
