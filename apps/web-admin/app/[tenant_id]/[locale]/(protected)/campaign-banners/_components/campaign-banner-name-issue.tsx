import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { CampaignBannerNameIssue } from "#lib/campaign-banner-name";

/** What a screen reader's user would hear, as the text of a warning. */
export const CampaignBannerNameIssueMessage = ({
  issue,
}: {
  issue: CampaignBannerNameIssue;
}) => (
  <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
    {issue.kind === "missing" ? (
      <Message message="admin.campaign_banners.name_missing" />
    ) : (
      <Message
        message="admin.campaign_banners.name_repeated"
        values={{ link: issue.linkUrl }}
      />
    )}
  </Suspense>
);
