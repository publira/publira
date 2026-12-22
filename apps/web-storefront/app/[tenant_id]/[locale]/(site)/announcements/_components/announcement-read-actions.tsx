import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import type { MemberAnnouncementItem } from "#lib/announcements";
import { getMessages } from "#lib/get-messages";

import {
  markAllAnnouncementsAsReadAction,
  markAnnouncementAsReadAction,
  markAnnouncementAsReadAndNavigateAction,
} from "../_lib/actions";

/**
 * What a reader can do with one announcement: mark it read while it is unread
 * and they are signed in, and follow its link.
 */
export const AnnouncementActions = async ({
  announcement,
  hasSession,
  tenantId,
}: {
  announcement: Pick<
    MemberAnnouncementItem,
    "id" | "isRead" | "linkUrl" | "title"
  >;
  hasSession: boolean;
  tenantId: string;
}) => {
  const { id, isRead, linkUrl, title } = announcement;

  if (!hasSession || isRead) {
    return linkUrl ? (
      <Suspense fallback={<SkeletonButton className="w-22" size="sm" />}>
        <LinkButton render={<LocaleLink href={linkUrl} />} size="sm">
          <Message message="storefront.announcements.open_link" />
        </LinkButton>
      </Suspense>
    ) : null;
  }

  const t = await getMessages();

  return (
    <>
      <ActionForm.Root
        action={markAnnouncementAsReadAction}
        className="grid justify-items-start gap-1"
        showSuccess={false}
      >
        <LocaleField />
        <input name="tenantId" type="hidden" value={tenantId} />
        <input name="announcementId" type="hidden" value={id} />
        <Suspense fallback={<SkeletonButton className="w-26" size="sm" />}>
          <ActionForm.Submit
            aria-label={t("storefront.announcements.mark_read_aria", {
              title,
            })}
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
        </Suspense>
      </ActionForm.Root>
      {linkUrl ? (
        <ActionForm.Root
          action={markAnnouncementAsReadAndNavigateAction}
          className="grid justify-items-start gap-1"
          showSuccess={false}
        >
          <LocaleField />
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="announcementId" type="hidden" value={id} />
          <Suspense fallback={<SkeletonButton className="w-42" size="sm" />}>
            <ActionForm.Submit
              aria-label={t(
                "storefront.announcements.open_and_mark_read_aria",
                {
                  title,
                }
              )}
              size="sm"
            >
              <ActionForm.Idle>
                <Message message="storefront.announcements.open_and_mark_read" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="storefront.common.updating" />
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </ActionForm.Root>
      ) : null}
    </>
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
