import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import {
  markAllAnnouncementsAsReadAction,
  markAnnouncementAsReadAction,
  markAnnouncementAsReadAndNavigateAction,
} from "../_lib/actions";

interface AnnouncementReadButtonProps {
  announcementId: string;
  tenantId: string;
  /** The announcement's title, which tells each row's control apart. */
  title: string;
}

export const MarkAnnouncementAsReadButton = async ({
  announcementId,
  tenantId,
  title,
}: AnnouncementReadButtonProps) => {
  const t = await getMessages();

  return (
    <ActionForm.Root
      action={markAnnouncementAsReadAction}
      className="grid justify-items-start gap-1"
      showSuccess={false}
    >
      <LocaleField />
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="announcementId" type="hidden" value={announcementId} />
      <ActionForm.Submit
        aria-label={t("storefront.announcements.mark_read_aria", { title })}
        size="sm"
        variant="outline"
      >
        <ActionForm.Idle>
          <Message message="storefront.common.mark_read" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="storefront.common.updating" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </ActionForm.Root>
  );
};

export const OpenAndMarkAnnouncementAsReadButton = async ({
  announcementId,
  tenantId,
  title,
}: AnnouncementReadButtonProps) => {
  const t = await getMessages();

  return (
    <ActionForm.Root
      action={markAnnouncementAsReadAndNavigateAction}
      className="grid justify-items-start gap-1"
      showSuccess={false}
    >
      <LocaleField />
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="announcementId" type="hidden" value={announcementId} />
      <ActionForm.Submit
        aria-label={t("storefront.announcements.open_and_mark_read_aria", {
          title,
        })}
        size="sm"
      >
        <ActionForm.Idle>
          <Message message="storefront.announcements.open_and_mark_read" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="storefront.common.updating" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </ActionForm.Root>
  );
};

export const MarkAllAnnouncementsAsReadButton = ({
  tenantId,
}: {
  tenantId: string;
}) => (
  <ActionForm.Root
    action={markAllAnnouncementsAsReadAction}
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
