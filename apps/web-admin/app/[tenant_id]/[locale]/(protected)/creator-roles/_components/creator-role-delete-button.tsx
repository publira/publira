import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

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
}: CreatorRoleDeleteButtonProps) => (
  <ConfirmButton.Root action={deleteCreatorRoleAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="creator_role_id" type="hidden" value={id} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.creator_roles.delete_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.creator_roles.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.creator_roles.delete_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="admin.creator_roles.delete_confirm_description"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.creator_roles.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
