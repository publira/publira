import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import { suspendReaderAction } from "../_lib/actions";

interface SuspendReaderButtonProps {
  /** The name the confirmation calls the reader by. */
  name: string;
  publicId: string;
  readerId: string;
  tenantId: string;
}

/** Suspends the reader once staff confirm it, since it signs them out too. */
export const SuspendReaderButton = ({
  name,
  publicId,
  readerId,
  tenantId,
}: SuspendReaderButtonProps) => (
  <ConfirmButton.Root
    action={suspendReaderAction}
    className="justify-items-start"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="public_id" type="hidden" value={publicId} />
    <input name="reader_id" type="hidden" value={readerId} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ConfirmButton.Trigger>
        <ActionForm.Idle>
          <Message message="admin.readers.suspend" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.readers.suspending" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message
              message="admin.readers.suspend_confirm_title"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.readers.suspend_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ConfirmButton.Action>
            <Message message="admin.readers.suspend_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
