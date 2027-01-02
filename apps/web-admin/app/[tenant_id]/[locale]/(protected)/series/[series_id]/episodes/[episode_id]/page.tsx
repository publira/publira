import * as ConsolePage from "@publira/layouts/admin/console-page";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { canWriteCatalogue } from "#components/tenant-role-gate";
import { getMessages } from "#lib/get-messages";

import {
  EditEpisodeActions,
  EditEpisodeContextLine,
  EditEpisodeDescription,
  EditEpisodeTitle,
} from "./_components/edit-episode-header";
import { EditEpisodeTabContent } from "./_components/edit-episode-tab-content";
import { EditEpisodeTabNav } from "./_components/edit-episode-tab-nav";
import type { EditEpisodePageProps } from "./_lib/edit-episode-context";

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, canWrite] = await Promise.all([getMessages(), canWriteCatalogue()]);

  return {
    title: canWrite
      ? t("admin.series.episodes.edit_title")
      : t("admin.series.episodes.view_title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "series_id", "episode_id");

/** The sections below, while the tab and the operator's role are read. */
const EditEpisodeSectionsSkeleton = () => (
  <div className="grid gap-6">
    <Skeleton className="h-40" />
    <Skeleton className="h-40" />
    <Skeleton className="h-40" />
  </div>
);

const EditEpisodePage = ({ params, searchParams }: EditEpisodePageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.Context>
          <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
            <EditEpisodeContextLine params={params} />
          </Suspense>
        </ConsolePage.Context>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
              <EditEpisodeTitle searchParams={searchParams} />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/episodes">
              <Message message="admin.series.episodes.edit_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <EditEpisodeDescription searchParams={searchParams} />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense
          fallback={
            <div className="flex gap-2">
              <SkeletonLine className="h-10 w-28" />
              <SkeletonLine className="h-10 w-28" />
            </div>
          }
        >
          <EditEpisodeActions params={params} />
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <FlashToast>
        <ClientMessage message="admin.series.episodes.created" />
      </FlashToast>
      <FlashToast keyName="created_in_review">
        <ClientMessage message="admin.series.episodes.review.created_submitted" />
      </FlashToast>
      <FlashToast keyName="title_updated">
        <ClientMessage message="admin.series.episodes.rename.updated" />
      </FlashToast>
      <FlashToast keyName="translation_deleted">
        <ClientMessage message="admin.series.episodes.translations.deleted" />
      </FlashToast>
      <FlashToast keyName="pricing_updated">
        <ClientMessage message="admin.series.episodes.pricing.updated" />
      </FlashToast>
      <FlashToast keyName="schedule_updated">
        <ClientMessage message="admin.series.episodes.schedule_updated" />
      </FlashToast>
      <FlashToast keyName="schedule_submitted">
        <ClientMessage message="admin.series.episodes.review.schedule_submitted" />
      </FlashToast>
      <FlashToast keyName="review_reopened">
        <ClientMessage message="admin.series.episodes.review.reopened" />
      </FlashToast>
      <FlashToast keyName="review_submitted">
        <ClientMessage message="admin.series.episodes.review.submitted" />
      </FlashToast>
      <FlashToast keyName="review_approved">
        <ClientMessage message="admin.series.episodes.review.approved" />
      </FlashToast>
      <FlashToast keyName="review_returned">
        <ClientMessage message="admin.series.episodes.review.returned" />
      </FlashToast>
      <FlashToast keyName="availability_updated">
        <ClientMessage message="admin.series.episodes.availability.updated" />
      </FlashToast>
      <FlashToast keyName="purchase_availability_updated">
        <ClientMessage message="admin.series.episodes.purchase_availability.updated" />
      </FlashToast>
      <FlashToast keyName="free_window_created">
        <ClientMessage message="admin.series.episodes.free_windows.created" />
      </FlashToast>
      <FlashToast keyName="campaign_price_created">
        <ClientMessage message="admin.series.episodes.campaign_prices.created" />
      </FlashToast>
      <FlashToast keyName="layout_updated">
        <ClientMessage message="admin.series.episodes.layout.updated" />
      </FlashToast>
      <FlashToast keyName="credits_updated">
        <ClientMessage message="admin.series.episodes.credits_updated" />
      </FlashToast>

      <Suspense fallback={<SkeletonLine className="h-9 w-56" />}>
        <EditEpisodeTabNav params={params} searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<EditEpisodeSectionsSkeleton />}>
        <EditEpisodeTabContent params={params} searchParams={searchParams} />
      </Suspense>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default EditEpisodePage;
