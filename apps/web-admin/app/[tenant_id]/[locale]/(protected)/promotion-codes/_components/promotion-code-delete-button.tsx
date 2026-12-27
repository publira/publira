import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { deletePromotionCodeAction } from "../_lib/actions";

interface PromotionCodeDeleteButtonProps {
  /** The code as the drawer shows it, which the dialog names it by. */
  code: string;
  codeId: string;
  /** The page of the list the drawer was opened from, which deleting returns to. */
  listToken: string;
  tenantId: string;
}

/**
 * Deletes the code once the operator confirms it, which closes the drawer on
 * the list. The dialog says what stays: the purchases the code discounted and
 * its redemptions keep its name.
 */
export const PromotionCodeDeleteButton = ({
  code,
  codeId,
  listToken,
  tenantId,
}: PromotionCodeDeleteButtonProps) => (
  <ConfirmButton.Root
    action={deletePromotionCodeAction}
    className="justify-items-start gap-2"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="promotion_code_id" type="hidden" value={codeId} />
    <input name="list_token" type="hidden" value={listToken} />
    <Suspense fallback={<SkeletonButton className="w-20" />}>
      <ConfirmButton.Trigger>
        <ActionForm.Idle>
          <Message message="admin.promotion_codes.delete" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.promotion_codes.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message
              message="admin.promotion_codes.delete_confirm_title"
              values={{ code }}
            />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.promotion_codes.delete_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.promotion_codes.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
