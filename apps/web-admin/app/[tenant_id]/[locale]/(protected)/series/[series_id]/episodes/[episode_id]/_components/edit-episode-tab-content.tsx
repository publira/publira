import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  TenantAdminOnly,
  TenantEditorFieldset,
} from "#components/tenant-role-gate";

import type { EditEpisodePageProps } from "../_lib/edit-episode-context";
import { resolveActiveTab } from "../_lib/edit-episode-context";
import { ApprovedEpisodeNotice } from "./approved-episode-notice";
import { EpisodeAvailabilitySection } from "./episode-availability-section";
import { EpisodeCampaignPricesSectionData } from "./episode-campaign-prices-section-data";
import { EpisodeCreditsSection } from "./episode-credits-section";
import { EpisodeDeleteSection } from "./episode-delete-section";
import { EpisodeEyeCatchSection } from "./episode-eye-catch-section";
import { EpisodeFreeWindowsSectionData } from "./episode-free-windows-section-data";
import {
  EpisodeImageList,
  EpisodeImageListDescription,
} from "./episode-image-list";
import { EpisodePagesSection } from "./episode-pages-section";
import { EpisodePreviewSection } from "./episode-preview-section";
import { EpisodePricingSection } from "./episode-pricing-section";
import { EpisodePurchaseAvailabilitySection } from "./episode-purchase-availability-section";
import { EpisodeReadingLayoutSection } from "./episode-reading-layout-section";
import { EpisodeReviewSectionData } from "./episode-review-section-data";
import { EpisodeScheduleSection } from "./episode-schedule-section";
import { EpisodeSectionBoundary } from "./episode-section-error";
import { EpisodeTitleSection } from "./episode-title-section";
import {
  PublishedEpisodeFieldset,
  PublishedEpisodeNotice,
} from "./published-episode-gate";

/**
 * What the tab the URL names holds. The preview belongs to the basic tab: it
 * turns the pages, which the eye-catch tab does not show.
 */
export const EditEpisodeTabContent = async ({
  params,
  searchParams,
}: Pick<EditEpisodePageProps, "params" | "searchParams">) => {
  const activeTab = await resolveActiveTab(searchParams);

  if (activeTab === "eye-catch") {
    return (
      <TenantEditorFieldset>
        <div className="grid gap-6">
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.eye_catch.error" />}
          >
            <Suspense fallback={null}>
              <PublishedEpisodeNotice params={params} />
            </Suspense>
            <Suspense fallback={null}>
              <ApprovedEpisodeNotice params={params} />
            </Suspense>
            <Suspense fallback={<Skeleton className="h-96" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeEyeCatchSection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
        </div>
      </TenantEditorFieldset>
    );
  }

  return (
    <>
      <TenantEditorFieldset>
        <div className="grid gap-6">
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.rename.error" />}
          >
            <Suspense fallback={null}>
              <PublishedEpisodeNotice params={params} />
            </Suspense>
            <Suspense fallback={null}>
              <ApprovedEpisodeNotice params={params} />
            </Suspense>
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeTitleSection
                  params={params}
                  searchParams={searchParams}
                />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.pricing.error" />}
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodePricingSection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.schedule_error" />}
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <EpisodeScheduleSection params={params} />
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.review.error" />}
          >
            <Suspense fallback={null}>
              <EpisodeReviewSectionData params={params} />
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={
              <Message message="admin.series.episodes.availability.error" />
            }
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeAvailabilitySection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={
              <Message message="admin.series.episodes.purchase_availability.error" />
            }
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodePurchaseAvailabilitySection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={
              <Message message="admin.series.episodes.free_windows.list_error" />
            }
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeFreeWindowsSectionData params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={
              <Message message="admin.series.episodes.campaign_prices.list_error" />
            }
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeCampaignPricesSectionData params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.credits_error" />}
          >
            <Suspense fallback={<Skeleton className="h-48" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeCreditsSection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.pages_error" />}
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodePagesSection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>

          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.image_list_error" />}
          >
            <ConsoleSection.Root>
              <ConsoleSection.Header>
                <ConsoleSection.Heading>
                  <ConsoleSection.Title>
                    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                      <Message message="admin.series.episodes.image_list_title" />
                    </Suspense>
                  </ConsoleSection.Title>
                  <Suspense fallback={null}>
                    <EpisodeImageListDescription params={params} />
                  </Suspense>
                </ConsoleSection.Heading>
              </ConsoleSection.Header>
              <Suspense fallback={<Skeleton className="h-32" />}>
                <EpisodeImageList params={params} />
              </Suspense>
            </ConsoleSection.Root>
          </EpisodeSectionBoundary>

          <EpisodeSectionBoundary
            title={<Message message="admin.series.episodes.layout.error" />}
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <PublishedEpisodeFieldset params={params}>
                <EpisodeReadingLayoutSection params={params} />
              </PublishedEpisodeFieldset>
            </Suspense>
          </EpisodeSectionBoundary>
        </div>
      </TenantEditorFieldset>

      {/* Outside the editors' fieldset: turning the pages changes nothing, so
          every member of staff who can open the episode can read it. */}
      <ConsoleSection.Root>
        <ConsoleSection.Header>
          <ConsoleSection.Heading>
            <ConsoleSection.Title>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.series.episodes.preview.title" />
              </Suspense>
            </ConsoleSection.Title>
            <ConsoleSection.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message message="admin.series.episodes.preview.description" />
              </Suspense>
            </ConsoleSection.Description>
          </ConsoleSection.Heading>
        </ConsoleSection.Header>
        <EpisodeSectionBoundary
          title={<Message message="admin.series.episodes.preview.error" />}
        >
          <Suspense fallback={<Skeleton className="h-[min(70svh,40rem)]" />}>
            <EpisodePreviewSection params={params} />
          </Suspense>
        </EpisodeSectionBoundary>
      </ConsoleSection.Root>

      <TenantAdminOnly>
        <EpisodeSectionBoundary
          title={<Message message="admin.series.episodes.delete.error" />}
        >
          <Suspense fallback={<Skeleton className="h-24" />}>
            <EpisodeDeleteSection params={params} />
          </Suspense>
        </EpisodeSectionBoundary>
      </TenantAdminOnly>
    </>
  );
};
