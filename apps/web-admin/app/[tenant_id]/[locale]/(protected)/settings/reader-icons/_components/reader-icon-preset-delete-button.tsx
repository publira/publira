import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";

import { deleteReaderIconPresetAction } from "../_lib/actions";

interface ReaderIconPresetDeleteButtonProps {
  /** Where the preset sits in the gallery, which is how the dialog names it. */
  position: number;
  presetId: string;
  tenantId: string;
}

/**
 * Removes one preset once staff confirm it. The API does not say how many
 * readers picked it, so the confirmation always warns that whoever did is left
 * without an icon. The tile leaves the gallery with the button in it, so
 * success is a toast.
 */
export const ReaderIconPresetDeleteButton = ({
  position,
  presetId,
  tenantId,
}: ReaderIconPresetDeleteButtonProps) => {
  const formId = `delete-reader-icon-preset-${presetId}`;

  return (
    <ActionForm.Root
      action={deleteReaderIconPresetAction}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="preset_id" type="hidden" value={presetId} />
      <SettledToast />
      <ActionForm.Fieldset className="grid">
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <ConfirmDialog.Trigger
              render={<Button size="sm" type="button" variant="destructive" />}
            >
              <ActionForm.Idle>
                <Message message="admin.settings.reader_icons.presets.delete" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.settings.reader_icons.presets.deleting" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>
              <ConfirmDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                  <Message
                    message="admin.settings.reader_icons.presets.delete_confirm_title"
                    values={{ position }}
                  />
                </Suspense>
              </ConfirmDialog.Title>
              <ConfirmDialog.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message message="admin.settings.reader_icons.presets.delete_confirm_description" />
                </Suspense>
              </ConfirmDialog.Description>
            </ConfirmDialog.Header>
            <ConfirmDialog.Footer>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Cancel>
                  <Message message="admin.common.cancel" />
                </ConfirmDialog.Cancel>
              </Suspense>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Action form={formId}>
                  <Message message="admin.settings.reader_icons.presets.delete_confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
