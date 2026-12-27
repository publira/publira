import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { removeTenantMemberAction } from "../_lib/actions";

interface MemberRemoveButtonProps {
  name: string;
  tenantId: string;
  userId: string;
}

/**
 * Takes every console role away from one member, once the admin has
 * confirmed it. The row goes away with the member, so success is a toast; a
 * refusal stays next to the row: removing the tenant's last admin is the case
 * the API turns down, and the row is still there to say so.
 */
export const MemberRemoveButton = ({
  name,
  tenantId,
  userId,
}: MemberRemoveButtonProps) => (
  <ConfirmButton.Root action={removeTenantMemberAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="user_id" type="hidden" value={userId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.members.remove_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.members.removing" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.members.remove_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="admin.members.remove_confirm_description"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.members.remove_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
