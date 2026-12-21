import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { closeRoyaltyStatementAction } from "../_lib/actions";

interface CloseStatementButtonProps {
  /**
   * The confirmation's `ConfirmDialog.Title`, naming the month, and its
   * `ConfirmDialog.Description`, stating the total payout the close fixes.
   */
  children: ReactNode;
  /**
   * The payout the description states, which the close is refused under when
   * the month no longer adds up to it.
   */
  payout: bigint;
  period: string;
  tenantId: string;
}

/**
 * Closes one month after the operator has confirmed its period and payout. The
 * button stays disabled while the close is in flight, and a successful close
 * leaves this screen for the statement, so the same month is never sent twice
 * from here; a second close from elsewhere is refused by the API.
 */
export const CloseStatementButton = ({
  children,
  payout,
  period,
  tenantId,
}: CloseStatementButtonProps) => {
  const formId = `close-royalty-statement-${period}`;

  return (
    <ActionForm.Root
      action={closeRoyaltyStatementAction}
      className="grid justify-items-start gap-2"
      id={formId}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="period" type="hidden" value={period} />
      <input name="payout" type="hidden" value={String(payout)} />
      <ActionForm.Fieldset>
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ConfirmDialog.Trigger render={<Button type="button" />}>
              <ActionForm.Idle>
                <Message message="admin.royalties.close.button" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.royalties.close.closing" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>{children}</ConfirmDialog.Header>
            <ConfirmDialog.Footer>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Cancel>
                  <Message message="admin.common.cancel" />
                </ConfirmDialog.Cancel>
              </Suspense>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Action form={formId}>
                  <Message message="admin.royalties.close.confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
