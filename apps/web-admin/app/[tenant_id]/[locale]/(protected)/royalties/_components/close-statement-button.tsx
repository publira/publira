import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { closeRoyaltyStatementAction } from "../_lib/actions";

interface CloseStatementButtonProps {
  /**
   * The confirmation's `ConfirmButton.Title`, naming the month, and its
   * `ConfirmButton.Description`, stating the total payout the close fixes.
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
}: CloseStatementButtonProps) => (
  <ConfirmButton.Root
    action={closeRoyaltyStatementAction}
    className="justify-items-start gap-2"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="period" type="hidden" value={period} />
    <input name="payout" type="hidden" value={String(payout)} />
    <Suspense fallback={<SkeletonButton className="w-32" />}>
      <ConfirmButton.Trigger variant="default">
        <ActionForm.Idle>
          <Message message="admin.royalties.close.button" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.royalties.close.closing" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>{children}</ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.royalties.close.confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
