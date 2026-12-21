import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchFormField } from "#components/eye-catch/form-field";
import { Message } from "#components/message";

import { updateCampaignBannerImageAction } from "../_lib/actions";
import type { CampaignBannerListItem } from "../campaign-banner-types";

interface CampaignBannerImageFormProps {
  banner: CampaignBannerListItem;
  tenantId: string;
}

/**
 * Replaces the banner's whole image through the shared cover image field.
 * There is no removing it: the API keeps a banner's image until another
 * replaces it, so the field offers no delete. `UpdateCampaignBanner` takes the
 * link, the alternative text, the window, and the published flag alongside,
 * and the Action reads them from the API as it saves rather than taking them
 * from this form: posting back the ones it was rendered with would undo a
 * change saved to them since.
 */
export const CampaignBannerImageForm = ({
  banner,
  tenantId,
}: CampaignBannerImageFormProps) => (
  <ActionForm.Root
    action={updateCampaignBannerImageAction}
    className="grid gap-4"
  >
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="campaign_banner_id" type="hidden" value={banner.id} />
    {/* A save refreshes the page with the image it stored, and the new
        timestamp remounts the field so the picked file does not outlive the
        save it was sent with. */}
    <EyeCatchFormField
      clearable={false}
      eyeCatchImageUpdatedAt={banner.imageUpdatedAt}
      key={banner.imageUpdatedAt}
      variants={banner.imageVariants}
    />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="admin.campaign_banners.form.image_update" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.campaign_banners.form.submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
