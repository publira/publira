import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface CampaignBannerTabNavProps {
  current: "basic" | "eye-catch";
  campaignBannerId: string;
}

export const CampaignBannerTabNav = async ({
  current,
  campaignBannerId,
}: CampaignBannerTabNavProps) => {
  const t = await getMessages();

  return (
    <GroupNav.Root aria-label={t("admin.campaign_banners.tabs_aria")}>
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <GroupNav.Link
          current={current === "basic"}
          href={encodePath("campaign-banners", campaignBannerId)}
          size="md"
        >
          <Message message="admin.campaign_banners.basic_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "eye-catch"}
          href={`${encodePath("campaign-banners", campaignBannerId)}?tab=eye-catch`}
          size="md"
        >
          <Message message="admin.campaign_banners.image_tab" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
