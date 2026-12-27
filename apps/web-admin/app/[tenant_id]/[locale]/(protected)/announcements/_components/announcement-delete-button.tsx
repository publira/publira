import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import type { AnnouncementItem } from "#lib/announcement-shared";

import { deleteAnnouncementAction } from "../_lib/actions";

/**
 * Deletes a scheduled announcement once the operator has confirmed it.
 * Success leaves for the list it is gone from.
 */
export const AnnouncementDeleteButton = ({
  announcement,
  tenantId,
}: {
  announcement: Pick<AnnouncementItem, "id">;
  tenantId: string;
}) => (
  <ConfirmButton.Root
    action={deleteAnnouncementAction}
    className="justify-items-start"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="announcement_id" type="hidden" value={announcement.id} />
    <Suspense fallback={<SkeletonButton className="w-20" />}>
      <ConfirmButton.Trigger>
        <ActionForm.Idle>
          <Message message="admin.announcements.delete_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.announcements.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-56" />}>
            <Message message="admin.announcements.delete_confirm" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.announcements.delete_confirm_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.announcements.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
