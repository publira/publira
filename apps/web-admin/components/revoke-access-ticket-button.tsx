import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import { revokeAccessTicketAction } from "#lib/access-ticket-actions";

interface RevokeTicketButtonProps {
  tenantId: string;
  ticketId: string;
}

/**
 * Revokes one ticket once staff confirm it. The row stays, relabelled as
 * revoked, and loses this button with it, so success is a toast.
 */
export const RevokeTicketButton = ({
  tenantId,
  ticketId,
}: RevokeTicketButtonProps) => (
  <ConfirmButton.Root action={revokeAccessTicketAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="access_ticket_id" type="hidden" value={ticketId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.access_tickets.revoke" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.access_tickets.revoking" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.access_tickets.revoke_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.access_tickets.revoke_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.access_tickets.revoke_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
