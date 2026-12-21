import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";

import { deleteCampaignBannerAction } from "../_lib/actions";

interface CampaignBannerDeleteButtonProps {
  /** The words drawn into the image, which the dialog names the banner by. */
  altText: string;
  id: string;
  /** Where the banner links, which names a banner nobody has described. */
  linkUrl: string;
  tenantId: string;
}

/**
 * Removes one banner, once the operator has confirmed it. The row leaves the
 * list with the button in it, so success is a toast.
 */
export const CampaignBannerDeleteButton = ({
  altText,
  id,
  linkUrl,
  tenantId,
}: CampaignBannerDeleteButtonProps) => {
  const formId = `delete-campaign-banner-${id}`;

  return (
    <ActionForm.Root
      action={deleteCampaignBannerAction}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="campaign_banner_id" type="hidden" value={id} />
      <SettledToast />
      <ActionForm.Fieldset className="grid">
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <ConfirmDialog.Trigger
              render={<Button size="sm" type="button" variant="destructive" />}
            >
              <ActionForm.Idle>
                <Message message="admin.campaign_banners.delete_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.campaign_banners.deleting" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>
              <ConfirmDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                  <Message message="admin.campaign_banners.delete_confirm_title" />
                </Suspense>
              </ConfirmDialog.Title>
              <ConfirmDialog.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  {altText ? (
                    <Message
                      message="admin.campaign_banners.delete_confirm_description_named"
                      values={{ name: altText }}
                    />
                  ) : (
                    <Message
                      message="admin.campaign_banners.delete_confirm_description"
                      values={{ link: linkUrl }}
                    />
                  )}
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
                  <Message message="admin.campaign_banners.delete_confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};
