"use client";

import { useClientMessages } from "#components/client-message";
import { ReorderList } from "#components/reorder-list";
import type * as Sortable from "#components/sortable-list";

import { reorderCampaignBannersAction } from "../_lib/actions";

interface CampaignBannerSortableListProps {
  /** One row per banner, composed on the server, in the tenant's order. */
  rows: Sortable.Row[];
  tenantId: string;
}

/** The order of the banner rows, and the write that changes it. */
export const CampaignBannerSortableList = ({
  rows,
  tenantId,
}: CampaignBannerSortableListProps) => {
  const t = useClientMessages();

  return (
    <ReorderList
      action={reorderCampaignBannersAction}
      aria-label={t("admin.campaign_banners.list_title")}
      rows={rows}
      tenantId={tenantId}
    />
  );
};
