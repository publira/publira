import type { Locale } from "@publira/i18n";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { CampaignBannerListItem } from "../campaign-banner-types";
import { CampaignBannerList } from "./campaign-banner-list";

interface CampaignBannerManagerProps {
  banners: CampaignBannerListItem[];
  /** Whether the operator may write the banners, which a tenant auditor may not. */
  canEdit: boolean;
  listErrorMessage?: string;
  locale: Locale;
  /** The moment each banner's standing is judged against. */
  now: Temporal.Instant;
  tenantId: string;
  /** The tenant's display zone, which every window is shown in. */
  timeZone: string;
}

export const CampaignBannerManager = ({
  banners,
  canEdit,
  listErrorMessage,
  locale,
  now,
  tenantId,
  timeZone,
}: CampaignBannerManagerProps) => {
  // A failed read still hands an empty array; the empty state next to the
  // error would read as "this tenant has no banners".
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.campaign_banners.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (banners.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.campaign_banners.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              {canEdit ? (
                <Message message="admin.campaign_banners.empty_description" />
              ) : (
                <Message message="admin.campaign_banners.empty_description_read_only" />
              )}
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Heading>
      </EmptyState.Root>
    );
  }

  return (
    <CampaignBannerList
      banners={banners}
      canEdit={canEdit}
      locale={locale}
      now={now}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};
