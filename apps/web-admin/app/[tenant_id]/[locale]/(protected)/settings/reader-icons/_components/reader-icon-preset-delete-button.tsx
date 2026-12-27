import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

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
}: ReaderIconPresetDeleteButtonProps) => (
  <ConfirmButton.Root action={deleteReaderIconPresetAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="preset_id" type="hidden" value={presetId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.settings.reader_icons.presets.delete" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.settings.reader_icons.presets.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message
              message="admin.settings.reader_icons.presets.delete_confirm_title"
              values={{ position }}
            />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.reader_icons.presets.delete_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.settings.reader_icons.presets.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
