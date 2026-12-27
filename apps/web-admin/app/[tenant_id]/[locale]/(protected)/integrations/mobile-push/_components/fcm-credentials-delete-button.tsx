import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { deleteFcmCredentialsAction } from "../_lib/actions";

/** Removes the stored credentials once the administrator confirms it. */
export const FcmCredentialsDeleteButton = ({
  tenantId,
}: {
  tenantId: string;
}) => (
  <ConfirmButton.Root action={deleteFcmCredentialsAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ConfirmButton.Trigger>
        <ActionForm.Idle>
          <Message message="admin.settings.mobile_push.delete" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.settings.mobile_push.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.settings.mobile_push.delete_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.mobile_push.delete_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ConfirmButton.Action>
            <Message message="admin.settings.mobile_push.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
