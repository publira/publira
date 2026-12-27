import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";

import { deleteReaderAction } from "../_lib/actions";

interface DeleteReaderButtonProps {
  /** The name the confirmation calls the reader by. */
  name: string;
  publicId: string;
  readerId: string;
  tenantId: string;
}

/**
 * Deletes the reader's account once staff confirm it. Success leaves for the
 * readers list, which raises the toast.
 */
export const DeleteReaderButton = ({
  name,
  publicId,
  readerId,
  tenantId,
}: DeleteReaderButtonProps) => (
  <ConfirmButton.Root
    action={deleteReaderAction}
    className="justify-items-start"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="public_id" type="hidden" value={publicId} />
    <input name="reader_id" type="hidden" value={readerId} />
    <Suspense fallback={<SkeletonButton className="w-20" />}>
      <ConfirmButton.Trigger>
        <ActionForm.Idle>
          <Message message="admin.readers.delete" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.readers.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message
              message="admin.readers.delete_confirm_title"
              values={{ name }}
            />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.readers.delete_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.readers.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
