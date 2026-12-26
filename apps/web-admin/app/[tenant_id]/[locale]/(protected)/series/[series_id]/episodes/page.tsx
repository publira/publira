import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import * as SectionErrorCatch from "@publira/ui-components/section-error-fallback";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { TenantEditorOnly } from "#components/tenant-role-gate";
import {
  isSignedInTenantAdmin,
  isSignedInTenantEditor,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import {
  cursorPageHrefs,
  DEFAULT_PAGE_SIZE,
  hasCursorPageLinks,
  parseCursorSearchParams,
} from "#lib/cursor-page";
import { listEpisodes } from "#lib/episode";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getTenantCurrency } from "#lib/public-api";
import { getSeries } from "#lib/series";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import {
  getTenantDisplayTimeZone,
  readTenantTimeZone,
} from "#lib/tenant-timezone";

import { SeriesImportDialog } from "../../_components/series-import-dialog";
import { EpisodeCampaignPricesDialog } from "./_components/episode-campaign-prices-dialog";
import { EpisodeCreditsRangeDialog } from "./_components/episode-credits-range-dialog";
import { EpisodeFreeWindowsDialog } from "./_components/episode-free-windows-dialog";
import { EpisodeSelectionProvider } from "./_components/episode-selection";
import { EpisodesSortableList } from "./_components/episodes-sortable-list";
import { SeriesTitle } from "./_components/series-title";
import {
  createSeriesCampaignPricesAction,
  createSeriesFreeWindowsAction,
  reorderEpisodesAction,
} from "./_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.series.episodes.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "series_id");

type SeriesEpisodesPageProps =
  PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes">;

const seriesEpisodesParamsSchema = z.object({
  series_id: routeParamString(),
});

const resolveSeriesId = async (params: SeriesEpisodesPageProps["params"]) => {
  const parsedParams = parseRouteParams(
    seriesEpisodesParamsSchema,
    await params
  );

  if (!parsedParams) {
    notFound();
  }

  return parsedParams.series_id;
};

const SeriesEpisodesHeaderSkeleton = () => (
  <>
    <ConsolePage.Heading>
      <ConsolePage.Context>
        <SkeletonLine className="h-4 w-40" />
      </ConsolePage.Context>
      <ConsolePage.Title>
        <SkeletonLine className="h-7 w-48" />
      </ConsolePage.Title>
      <ConsolePage.Description>
        <SkeletonLine className="h-4 w-72" />
      </ConsolePage.Description>
    </ConsolePage.Heading>
    <ConsolePage.Actions>
      <div className="flex flex-wrap gap-2">
        <SkeletonLine className="h-10 w-28" />
        <SkeletonLine className="h-10 w-28" />
        <SkeletonLine className="h-10 w-28" />
        <SkeletonLine className="h-10 w-28" />
        <SkeletonLine className="h-10 w-28" />
      </div>
    </ConsolePage.Actions>
  </>
);

const SeriesEpisodesListSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-6 w-48" />
    <SkeletonLine className="h-4 w-72" />
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
  </div>
);

/**
 * The bulk actions write on the series by its ID, so they wait for the series
 * read and stay out while that read fails.
 */
const SeriesEpisodeBulkActions = async ({
  params,
}: Pick<SeriesEpisodesPageProps, "params">) => {
  const [seriesId, tenantId, locale] = await Promise.all([
    resolveSeriesId(params),
    getTenantId(),
    getLocale(),
  ]);

  const [
    seriesResult,
    timeZone,
    currency,
    isTenantAdmin,
    episodeReviewSettingsResult,
  ] = await Promise.all([
    getSeries({ publicId: seriesId }),
    readTenantTimeZone(tenantId),
    getTenantCurrency(tenantId),
    isSignedInTenantAdmin(tenantId),
    getTenantEpisodeReviewSettings(tenantId, locale),
  ]);

  await redirectToLoginIfSessionRejected(episodeReviewSettingsResult);

  if (!seriesResult.ok) {
    return null;
  }

  // A published episode is not reviewed again, so while the tenant requires
  // review the API leaves its credits to a Tenant admin. A setting that could
  // not be read is taken as off, and the API refuses what that offers.
  const reviewRequired =
    episodeReviewSettingsResult.ok &&
    episodeReviewSettingsResult.episodeReviewRequired;

  // A price entered in no currency is a number nobody can read, so the actions
  // that take one stay out while the currency cannot be read.
  return (
    <>
      <EpisodeCreditsRangeDialog
        canChangePublished={isTenantAdmin || !reviewRequired}
        canSetShare={isTenantAdmin}
        seriesId={seriesResult.series.id}
      />
      <EpisodeFreeWindowsDialog
        action={createSeriesFreeWindowsAction}
        seriesId={seriesResult.series.id}
        timeZone={timeZone}
      />
      {currency ? (
        <EpisodeCampaignPricesDialog
          action={createSeriesCampaignPricesAction}
          currency={currency}
          key={currency}
          seriesId={seriesResult.series.id}
          timeZone={timeZone}
        />
      ) : null}
      {currency ? (
        <SeriesImportDialog
          currency={currency}
          seriesPublicId={seriesResult.series.publicId}
          tenantId={tenantId}
        />
      ) : null}
    </>
  );
};

const SeriesEpisodesChrome = async ({
  params,
}: Pick<SeriesEpisodesPageProps, "params">) => {
  const seriesId = await resolveSeriesId(params);

  return (
    <>
      <ConsolePage.Heading>
        <ConsolePage.Context>
          <SectionErrorCatch.Root fallback={seriesId}>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <SeriesTitle seriesPublicId={seriesId} />
            </Suspense>
          </SectionErrorCatch.Root>
        </ConsolePage.Context>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Message message="admin.series.episodes.list_title" />
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/episodes">
              <Message message="admin.series.episodes.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Message message="admin.series.episodes.list_description" />
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <div className="flex flex-wrap gap-2">
          <Suspense fallback={null}>
            <TenantEditorOnly>
              <LinkButton
                render={
                  <Link
                    href={encodePath("series", seriesId, "episodes", "new")}
                  />
                }
              >
                <Message message="admin.series.episodes.new_action" />
              </LinkButton>
              <SectionErrorBoundary
                title={
                  <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                    <Message message="admin.series.episodes.bulk_actions_error" />
                  </Suspense>
                }
              >
                <Suspense fallback={null}>
                  <SeriesEpisodeBulkActions params={params} />
                </Suspense>
              </SectionErrorBoundary>
            </TenantEditorOnly>
          </Suspense>
          <LinkButton
            render={<Link href={encodePath("series", seriesId)} />}
            variant="outline"
          >
            <Message message="admin.series.episodes.back_to_series" />
          </LinkButton>
        </div>
      </ConsolePage.Actions>
    </>
  );
};

const SeriesEpisodesData = async ({
  params,
  searchParams,
}: SeriesEpisodesPageProps) => {
  const [seriesId, sp, tenantId, locale] = await Promise.all([
    resolveSeriesId(params),
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { token } = parseCursorSearchParams(sp);

  const [
    seriesResult,
    timeZone,
    t,
    canEdit,
    currency,
    episodeReviewSettingsResult,
  ] = await Promise.all([
    getSeries({ publicId: seriesId }),
    getTenantDisplayTimeZone(tenantId),
    getMessagesFor(locale),
    isSignedInTenantEditor(tenantId),
    getTenantCurrency(tenantId),
    getTenantEpisodeReviewSettings(tenantId, locale),
  ]);

  await redirectToLoginIfSessionRejected(episodeReviewSettingsResult);

  if (!seriesResult.ok) {
    if (seriesResult.notFound) {
      notFound();
    }

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="admin.series.episodes.list_error" />
          </SectionError.Title>
          <SectionError.Description>
            {seriesResult.message}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const result = await listEpisodes({
    seriesId: seriesResult.series.id,
    token,
  });

  const pageHrefs = cursorPageHrefs(result);
  const hasPageLinks = hasCursorPageLinks(pageHrefs);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="admin.series.episodes.list_error" />
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (result.episodes.length === 0) {
    return (
      <>
        <CursorPageEmptyState
          hasPageLinks={hasPageLinks}
          itemLabel={t("admin.series.episodes.title")}
        >
          <EmptyState.Heading>
            <EmptyState.Title>
              {t("admin.series.episodes.empty_title")}
            </EmptyState.Title>
            <EmptyState.Description>
              <Message message="admin.series.episodes.empty_description" />
            </EmptyState.Description>
          </EmptyState.Heading>
          {canEdit ? (
            <EmptyState.Actions>
              <LinkButton
                render={
                  <Link
                    href={encodePath("series", seriesId, "episodes", "new")}
                  />
                }
              >
                <Message message="admin.series.episodes.create_action" />
              </LinkButton>
            </EmptyState.Actions>
          ) : null}
        </CursorPageEmptyState>
        {hasPageLinks ? (
          <PaginationFooter.Root>
            <PaginationFooter.Description>
              {t("admin.series.episodes.pagination_description", {
                count: DEFAULT_PAGE_SIZE,
              })}
            </PaginationFooter.Description>
            <PaginationFooter.Controls
              {...pageHrefs}
              aria-label={t("admin.series.episodes.pagination_aria")}
            />
          </PaginationFooter.Root>
        ) : null}
      </>
    );
  }

  return (
    <>
      <div className="grid gap-3">
        {canEdit ? (
          <p className="text-xs text-muted-foreground">
            <Message message="admin.series.episodes.drag_description" />
            {hasPageLinks ? (
              <Message message="admin.series.episodes.drag_page_description" />
            ) : null}
          </p>
        ) : null}
        <EpisodesSortableList
          canEdit={canEdit}
          currency={currency}
          episodes={result.episodes}
          reorderAction={reorderEpisodesAction}
          // Only to mark the rows waiting on review, so a read that failed
          // leaves them unmarked rather than the list unreadable.
          reviewRequired={
            episodeReviewSettingsResult.ok &&
            episodeReviewSettingsResult.episodeReviewRequired
          }
          seriesAvailability={seriesResult.series.availability}
          seriesId={seriesResult.series.id}
          seriesPublicId={seriesId}
          timeZone={timeZone}
        />
      </div>
      <PaginationFooter.Root>
        <PaginationFooter.Description>
          {t("admin.series.episodes.pagination_description", {
            count: DEFAULT_PAGE_SIZE,
          })}
        </PaginationFooter.Description>
        <PaginationFooter.Controls
          {...pageHrefs}
          aria-label={t("admin.series.episodes.pagination_aria")}
        />
      </PaginationFooter.Root>
    </>
  );
};

const SeriesEpisodesPage = ({
  params,
  searchParams,
}: SeriesEpisodesPageProps) => (
  <EpisodeSelectionProvider>
    <ConsolePage.Root>
      <ConsolePage.Header>
        <Suspense fallback={<SeriesEpisodesHeaderSkeleton />}>
          <SeriesEpisodesChrome params={params} />
        </Suspense>
      </ConsolePage.Header>
      <ConsolePage.Content>
        <FlashToast keyName="deleted">
          <ClientMessage message="admin.series.episodes.delete.deleted" />
        </FlashToast>
        {/*
          A failed read hands back an empty `episodes`, so the empty state
          has to stay behind `result.ok`. Otherwise the screen says the list
          could not be displayed and that nothing is registered at once, and
          offers a create button for a list nobody managed to read.
        */}
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.series.episodes.list_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<SeriesEpisodesListSkeleton />}>
            <SeriesEpisodesData params={params} searchParams={searchParams} />
          </Suspense>
        </SectionErrorBoundary>
      </ConsolePage.Content>
    </ConsolePage.Root>
  </EpisodeSelectionProvider>
);

export default SeriesEpisodesPage;
