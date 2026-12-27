import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { deleteSubscriptionPlanAction } from "../_lib/actions";

interface SubscriptionPlanDeleteButtonProps {
  id: string;
  /** The plan's name, which the dialog names it by. */
  name: string;
  tenantId: string;
}

/**
 * Removes one plan, once the operator has confirmed it. The row leaves the
 * list with the button in it, so success is a toast. A plan anyone has
 * subscribed to is refused by the API, and the message beside the button says
 * to unpublish it instead.
 */
export const SubscriptionPlanDeleteButton = ({
  id,
  name,
  tenantId,
}: SubscriptionPlanDeleteButtonProps) => (
  <ConfirmButton.Root action={deleteSubscriptionPlanAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="subscription_plan_id" type="hidden" value={id} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.subscription_plans.delete_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.subscription_plans.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.subscription_plans.delete_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="admin.subscription_plans.delete_confirm_description"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.subscription_plans.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
