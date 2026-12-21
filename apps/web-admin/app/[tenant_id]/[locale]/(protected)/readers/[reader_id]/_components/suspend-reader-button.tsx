import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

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
}: SuspendReaderButtonProps) => {
  const formId = `suspend-reader-${publicId}`;

  return (
    <ActionForm.Root
      action={suspendReaderAction}
      className="grid gap-1"
      id={formId}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="public_id" type="hidden" value={publicId} />
      <input name="reader_id" type="hidden" value={readerId} />
      <ActionForm.Fieldset>
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <ConfirmDialog.Trigger
              render={<Button type="button" variant="outline" />}
            >
              <ActionForm.Idle>
                <Message message="admin.readers.suspend" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.readers.suspending" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>
              <ConfirmDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                  <Message
                    message="admin.readers.suspend_confirm_title"
                    values={{ name }}
                  />
                </Suspense>
              </ConfirmDialog.Title>
              <ConfirmDialog.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message message="admin.readers.suspend_confirm_description" />
                </Suspense>
              </ConfirmDialog.Description>
            </ConfirmDialog.Header>
            <ConfirmDialog.Footer>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Cancel>
                  <Message message="admin.common.cancel" />
                </ConfirmDialog.Cancel>
              </Suspense>
              <Suspense fallback={<SkeletonButton className="w-24" />}>
                <ConfirmDialog.Action form={formId}>
                  <Message message="admin.readers.suspend_confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
