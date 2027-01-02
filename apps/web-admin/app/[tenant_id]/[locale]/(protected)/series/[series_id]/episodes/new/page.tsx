import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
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
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantEditorRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { isSignedInTenantEditor } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getTenantCurrency } from "#lib/public-api";
import { resolvePurchaseAvailability } from "#lib/purchase-availability";
import { getSeries } from "#lib/series";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import { getTenantPurchaseSettings } from "#lib/tenant-purchase-settings";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { SeriesLoadError } from "../../../_components/series-load-error";
import { EpisodeForm } from "../_components/episode-form";
import { SeriesTitle } from "../_components/series-title";
import { createEpisodeAction } from "../_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isEditor] = await Promise.all([
    getMessages(),
    isSignedInTenantEditor(tenantId),
  ]);

  return {
    title: isEditor
      ? t("admin.series.episodes.new_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "series_id");

type NewEpisodePageProps =
  PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/new">;

const newEpisodeParamsSchema = z.object({
  series_id: routeParamString(),
});

const resolveSeriesId = async (params: NewEpisodePageProps["params"]) => {
  const parsedParams = parseRouteParams(newEpisodeParamsSchema, await params);

  if (!parsedParams) {
    notFound();
  }

  return parsedParams.series_id;
};

const NewEpisodeContext = async ({
  params,
}: Pick<NewEpisodePageProps, "params">) => {
  const seriesId = await resolveSeriesId(params);

  return (
    <SectionErrorCatch.Root fallback={seriesId}>
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <SeriesTitle seriesPublicId={seriesId} />
      </Suspense>
    </SectionErrorCatch.Root>
  );
};

const NewEpisodeActions = async ({
  params,
}: Pick<NewEpisodePageProps, "params">) => {
  const seriesId = await resolveSeriesId(params);

  return (
    <div className="flex gap-2">
      <LinkButton
        render={<Link href={encodePath("series", seriesId, "episodes")} />}
        variant="outline"
      >
        <Message message="admin.series.episodes.back_to_list" />
      </LinkButton>
      <LinkButton
        render={<Link href={encodePath("series", seriesId)} />}
        variant="outline"
      >
        <Message message="admin.series.episodes.back_to_series" />
      </LinkButton>
    </div>
  );
};

const NewEpisodeFormData = async ({
  params,
}: Pick<NewEpisodePageProps, "params">) => {
  const [seriesId, tenantId] = await Promise.all([
    resolveSeriesId(params),
    getTenantId(),
  ]);

  const [
    timeZone,
    seriesResult,
    purchaseSettingsResult,
    currency,
    reviewSettingsResult,
  ] = await Promise.all([
    readTenantTimeZone(tenantId),
    getSeries({ publicId: seriesId }),
    getTenantPurchaseSettings(),
    getTenantCurrency(tenantId),
    getTenantEpisodeReviewSettings(),
  ]);

  if (!seriesResult.ok) {
    if (seriesResult.notFound) {
      notFound();
    }

    return <SeriesLoadError message={seriesResult.message} />;
  }

  // A price entered in no currency is a number nobody can read, so the form
  // waits for the tenant's.
  if (!currency) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="admin.price.currency_unavailable" />
          </SectionError.Title>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  return (
    <EpisodeForm
      action={createEpisodeAction}
      currency={currency}
      // A failed read leaves the note out; the API submits the episode either way.
      reviewRequired={
        reviewSettingsResult.ok && reviewSettingsResult.episodeReviewRequired
      }
      seriesAvailability={seriesResult.series.availability}
      seriesId={seriesResult.series.id}
      seriesPurchaseAvailability={
        purchaseSettingsResult.ok
          ? resolvePurchaseAvailability(
              purchaseSettingsResult.settings.purchaseAvailability,
              seriesResult.purchaseAvailability
            )
          : undefined
      }
      seriesPublicId={seriesId}
      seriesReadingPeriodHours={seriesResult.series.readingPeriodHours}
      seriesRentalPeriodHours={seriesResult.series.rentalPeriodHours}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const NewEpisodeFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="h-24" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const NewEpisodePage = ({ params }: Pick<NewEpisodePageProps, "params">) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantEditorRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.Context>
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <NewEpisodeContext params={params} />
              </Suspense>
            </ConsolePage.Context>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.series.episodes.new_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/catalog/episodes#creating-an-episode">
                  <Message message="admin.series.episodes.new_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.series.episodes.new_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonLine className="h-10 w-56" />}>
              <NewEpisodeActions params={params} />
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
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.common.form_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<NewEpisodeFormSkeleton />}>
              <NewEpisodeFormData params={params} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantEditorRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default NewEpisodePage;
