import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { cancelTenantAdminInvitationAction } from "../_lib/actions";

interface InvitationCancelButtonProps {
  email: string;
  invitationId: string;
  tenantId: string;
}

/**
 * Stops one pending invitation link from working, once confirmed. The row
 * stays, relabelled as canceled, and loses this button with it, so success is
 * a toast.
 */
export const InvitationCancelButton = ({
  email,
  invitationId,
  tenantId,
}: InvitationCancelButtonProps) => (
  <ConfirmButton.Root action={cancelTenantAdminInvitationAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="invitation_id" type="hidden" value={invitationId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.members.cancel_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.members.canceling" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.members.cancel_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="admin.members.cancel_confirm_description"
              values={{ email }}
            />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.members.cancel_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
