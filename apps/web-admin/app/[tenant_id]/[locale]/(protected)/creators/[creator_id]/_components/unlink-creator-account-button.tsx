import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { unlinkCreatorAccountAction } from "../../_lib/actions";

interface UnlinkCreatorAccountButtonProps {
  creatorId: string;
  creatorPublicId: string;
  /** The name the confirmation calls the reader by. */
  name: string;
  readerId: string;
  tenantId: string;
}

/** Removes one link once staff confirm it. */
export const UnlinkCreatorAccountButton = ({
  creatorId,
  creatorPublicId,
  name,
  readerId,
  tenantId,
}: UnlinkCreatorAccountButtonProps) => (
  <ConfirmButton.Root
    action={unlinkCreatorAccountAction}
    className="justify-items-start"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="creator_id" type="hidden" value={creatorId} />
    <input name="creator_public_id" type="hidden" value={creatorPublicId} />
    <input name="reader_id" type="hidden" value={readerId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.creators.accounts.unlink" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.creators.accounts.unlinking" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message
              message="admin.creators.accounts.unlink_confirm_title"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.creators.accounts.unlink_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.creators.accounts.unlink_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
