import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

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
}: CampaignBannerDeleteButtonProps) => (
  <ConfirmButton.Root action={deleteCampaignBannerAction}>
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="campaign_banner_id" type="hidden" value={id} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ConfirmButton.Trigger size="sm">
        <ActionForm.Idle>
          <Message message="admin.campaign_banners.delete_action" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="admin.campaign_banners.deleting" />
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.campaign_banners.delete_confirm_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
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
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.campaign_banners.delete_confirm_action" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);
