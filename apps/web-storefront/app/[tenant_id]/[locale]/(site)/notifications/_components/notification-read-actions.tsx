import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";

import {
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from "../_lib/actions";

/**
 * `aria-label` names the notification, so each row's control is told apart.
 */
export const MarkNotificationAsReadButton = ({
  "aria-label": ariaLabel,
  notificationId,
  tenantId,
}: {
  "aria-label": string;
  notificationId: string;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={markNotificationAsReadAction}
    className="grid justify-items-start gap-1"
    showSuccess={false}
  >
    <LocaleField />
    <input name="tenantId" type="hidden" value={tenantId} />
    <input name="notificationId" type="hidden" value={notificationId} />
    <Suspense fallback={<SkeletonButton className="w-26" size="sm" />}>
      <ActionForm.Submit aria-label={ariaLabel} size="sm" variant="outline">
        <ActionForm.Idle>
          <Message message="storefront.common.mark_read" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="storefront.common.updating" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

export const MarkAllNotificationsAsReadButton = ({
  tenantId,
}: {
  tenantId: string;
}) => (
  <ActionForm.Root
    action={markAllNotificationsAsReadAction}
    className="grid justify-items-end gap-1"
    showSuccess={false}
  >
    <LocaleField />
    <input name="tenantId" type="hidden" value={tenantId} />
    <Suspense fallback={<SkeletonButton className="w-34" size="sm" />}>
      <ActionForm.Submit size="sm" variant="outline">
        <ActionForm.Idle>
          <Message message="storefront.common.mark_all_read" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="storefront.common.updating" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);
