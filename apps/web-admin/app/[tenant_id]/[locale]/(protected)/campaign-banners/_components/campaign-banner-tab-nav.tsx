import { SkeletonLine } from "@publira/ui-components/skeleton";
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
      <GroupNav.Link
        current={current === "basic"}
        href={`/campaign-banners/${campaignBannerId}`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.campaign_banners.basic_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "eye-catch"}
        href={`/campaign-banners/${campaignBannerId}?tab=eye-catch`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.campaign_banners.image_tab" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
