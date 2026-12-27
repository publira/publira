import { toViewerPages } from "@publira/comic-viewer-shell";
import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import { Fieldset } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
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
import { searchParamEnum } from "@publira/utils/search-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { z } from "zod";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { EyeCatchAspectImages } from "#components/eye-catch/aspect-images";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  canWriteCatalogue,
  TenantAdminOnly,
  TenantEditorFieldset,
  TenantEditorOnly,
} from "#components/tenant-role-gate";
import { TranslationTabs } from "#components/translation-tabs";
import {
  isSignedInTenantEditor,
  isSignedInTenantEditorButNotAdmin,
  redirectToLoginIfSessionRejected,
  verifyAdminSession,
} from "#lib/auth-session";
import { listAllCreators } from "#lib/creator";
import { listCreatorRoles } from "#lib/creator-roles";
import { parseEditTab } from "#lib/edit-tab-search-params";
import type { EditTab } from "#lib/edit-tab-search-params";
import {
  getEpisode,
  listEpisodeCredits,
  listEpisodeImages,
} from "#lib/episode";
import { listEpisodeCampaignPrices } from "#lib/episode-campaign-price";
import { listEpisodeFreeWindows } from "#lib/episode-free-window";
import { listEpisodeReviews } from "#lib/episode-review";
import { formDraftKey } from "#lib/form-draft";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getTenantCurrency } from "#lib/public-api";
import { resolvePurchaseAvailability } from "#lib/purchase-availability";
import { resolveReadingLayout } from "#lib/reading-layout";
import { getSeries } from "#lib/series";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import { findTenantLocales } from "#lib/tenant-locales";
import { getTenantPurchaseSettings } from "#lib/tenant-purchase-settings";
import {
  getTenantDisplayTimeZone,
  readTenantTimeZone,
} from "#lib/tenant-timezone";
import {
  resolveTranslationToEdit,
  translationEditPath,
} from "#lib/translation-locales";

import { EpisodeAvailabilityForm } from "./_components/episode-availability-form";
import { EpisodeCampaignPricesSection } from "./_components/episode-campaign-prices-section";
import { EpisodeContext } from "./_components/episode-context";
import { EpisodeCreatorCreditsForm } from "./_components/episode-creator-credits-form";
import { EpisodeDeleteDialog } from "./_components/episode-delete-dialog";
import { EpisodeEyeCatchForm } from "./_components/episode-eye-catch-form";
import { EpisodeFreeWindowsSection } from "./_components/episode-free-windows-section";
import { EpisodeImagesSortableGrid } from "./_components/episode-images-sortable-grid";
import { EpisodePagesForm } from "./_components/episode-pages-form";
import { EpisodePreview } from "./_components/episode-preview";
import { EpisodePricingForm } from "./_components/episode-pricing-form";
import { EpisodePurchaseAvailabilityForm } from "./_components/episode-purchase-availability-form";
import { EpisodeReadingLayoutForm } from "./_components/episode-reading-layout-form";
import { EpisodeReviewDecisionForm } from "./_components/episode-review-decision-form";
import { EpisodeReviewSection } from "./_components/episode-review-section";
import { EpisodeReviewSubmitForm } from "./_components/episode-review-submit-form";
import { EpisodeScheduleForm } from "./_components/episode-schedule-form";
import { EpisodeTabNav } from "./_components/episode-tab-nav";
import { EpisodeTitleForm } from "./_components/episode-title-form";
import { EpisodeTranslationDeleteButton } from "./_components/episode-translation-delete-button";
import {
  createEpisodeCampaignPriceAction,
  createEpisodeFreeWindowAction,
  decideEpisodeReviewAction,
  deleteEpisodeAction,
  deleteEpisodeCampaignPriceAction,
  deleteEpisodeFreeWindowAction,
  deleteEpisodeTranslationAction,
  deleteEpisodeImageAction,
  renewEpisodePreviewUrlsAction,
  reorderEpisodeImagesAction,
  updateEpisodeAvailabilityAction,
  updateEpisodeEyeCatchAction,
  updateEpisodeLayoutAction,
  updateEpisodePricingAction,
  updateEpisodePurchaseAvailabilityAction,
  replaceEpisodeCreditsAction,
  submitEpisodeForReviewAction,
  updateEpisodeScheduleAction,
  updateEpisodeTitleAction,
  uploadEpisodeEyeCatchAspectImageAction,
} from "./_lib/actions";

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

type EditEpisodePageProps =
  PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/[episode_id]">;

type EditEpisodeSectionProps = Pick<EditEpisodePageProps, "params">;

type EditEpisodeTabProps = Pick<EditEpisodePageProps, "searchParams">;

const editEpisodeParamsSchema = z.object({
  episode_id: routeParamString(),
  series_id: routeParamString(),
});

/**
 * The language whose title the title section edits. Absent, or naming a
 * locale this build does not serve or the site does not offer, it is the one
 * {@link resolveTranslationToEdit} picks.
 */
const editEpisodeSearchParamsSchema = z.object({
  locale: searchParamEnum(getLocales(), { fallback: "" }),
});

interface EditEpisodeContext {
  episodeId: string;
  locale: Locale;
  seriesId: string;
  tenantId: string;
}

const resolveEditEpisodeContext = async (
  params: EditEpisodePageProps["params"]
): Promise<EditEpisodeContext> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(editEpisodeParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  return {
    episodeId: parsedParams.episode_id,
    seriesId: parsedParams.series_id,
    locale,
    tenantId,
  };
};

const loadEpisode = async ({ episodeId, seriesId }: EditEpisodeContext) => {
  const result = await getEpisode({
    publicId: episodeId,
    seriesPublicId: seriesId,
  });

  if (!result.ok && result.notFound) {
    notFound();
  }

  return result;
};

const EpisodeSectionError = ({
  message,
  title,
}: {
  message: string;
  title: ReactNode;
}) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          {title}
        </Suspense>
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
  </SectionError.Root>
);

/**
 * What keeps a failure no copy describes to the one section that met it, under
 * the title {@link EpisodeSectionError} gives the failures that have copy.
 */
const EpisodeSectionBoundary = ({
  children,
  title,
}: {
  children: ReactNode;
  title: ReactNode;
}) => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        {title}
      </Suspense>
    }
  >
    {children}
  </SectionErrorBoundary>
);

const resolveActiveTab = async (
  searchParams: EditEpisodePageProps["searchParams"]
): Promise<EditTab> => parseEditTab(await searchParams);

const EditEpisodeTitle = async ({ searchParams }: EditEpisodeTabProps) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.series.episodes.eye_catch_title" />
    ) : (
      <Message message="admin.series.episodes.eye_catch_view_title" />
    );
  }

  return canWrite ? (
    <Message message="admin.series.episodes.edit_title" />
  ) : (
    <Message message="admin.series.episodes.view_title" />
  );
};

const EditEpisodeDescription = async ({
  searchParams,
}: EditEpisodeTabProps) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.series.episodes.eye_catch_description" />
    ) : (
      <Message message="admin.series.episodes.eye_catch_view_description" />
    );
  }

  return canWrite ? (
    <Message message="admin.series.episodes.edit_description" />
  ) : (
    <Message message="admin.series.episodes.view_description" />
  );
};

const EditEpisodeTabNav = async ({
  params,
  searchParams,
}: Pick<EditEpisodePageProps, "params" | "searchParams">) => {
  const [{ episodeId, seriesId }, activeTab] = await Promise.all([
    resolveEditEpisodeContext(params),
    resolveActiveTab(searchParams),
  ]);

  return (
    <EpisodeTabNav
      current={activeTab}
      episodeId={episodeId}
      seriesId={seriesId}
    />
  );
};

const EditEpisodeContextLine = async ({ params }: EditEpisodeSectionProps) => {
  const { episodeId, seriesId } = await resolveEditEpisodeContext(params);

  return (
    <SectionErrorCatch.Root
      fallback={
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message
            message="admin.series.episodes.context"
            values={{ episode: episodeId, series: seriesId }}
          />
        </Suspense>
      }
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
        <EpisodeContext episodePublicId={episodeId} seriesPublicId={seriesId} />
      </Suspense>
    </SectionErrorCatch.Root>
  );
};

const EditEpisodeActions = async ({ params }: EditEpisodeSectionProps) => {
  const { seriesId } = await resolveEditEpisodeContext(params);

  return (
    <div className="flex gap-2">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <LinkButton
          render={<Link href={encodePath("series", seriesId, "episodes")} />}
          variant="outline"
        >
          <Message message="admin.series.episodes.back_to_list" />
        </LinkButton>
      </Suspense>
      <TenantEditorOnly>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <LinkButton
            render={
              <Link href={encodePath("series", seriesId, "episodes", "new")} />
            }
            variant="outline"
          >
            <Message message="admin.series.episodes.create_another_action" />
          </LinkButton>
        </Suspense>
      </TenantEditorOnly>
    </div>
  );
};

const EpisodeTitleSection = async ({
  params,
  searchParams,
}: Pick<EditEpisodePageProps, "params" | "searchParams">) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, tenantLocales, rawSearchParams, operator] =
    await Promise.all([
      loadEpisode(context),
      findTenantLocales(context.tenantId),
      searchParams,
      verifyAdminSession(context.tenantId),
    ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.rename.error" />}
      />
    );
  }

  const { translations } = episodeResult;

  const { locales, shownLocale, translation, visibleLocales } =
    resolveTranslationToEdit({
      requestedLocale:
        editEpisodeSearchParamsSchema.parse(rawSearchParams).locale ||
        undefined,
      tenantLocales,
      translations,
    });

  const title = translation?.title ?? "";

  const episodePath = encodePath(
    "series",
    context.seriesId,
    "episodes",
    context.episodeId
  );

  return (
    <EpisodeTitleForm
      action={updateEpisodeTitleAction}
      draftKey={formDraftKey(
        "episode-title",
        operator.publicId,
        context.tenantId,
        context.episodeId,
        shownLocale ?? ""
      )}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialTitle={title}
      // A key per translation and title, so a saved change, or another
      // language's tab, remounts the field with what it holds.
      key={`${context.episodeId}:title:${shownLocale ?? ""}:${title}`}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
      translated={translation !== undefined}
      translationLocale={shownLocale}
    >
      {shownLocale ? (
        <TranslationTabs
          hrefFor={(code) => translationEditPath(episodePath, code)}
          locales={locales}
          selectedLocale={shownLocale}
          translatedLocales={visibleLocales}
        >
          {translation && translations.length > 1 ? (
            <EpisodeTranslationDeleteButton
              action={deleteEpisodeTranslationAction}
              episodeId={episodeResult.episode.id}
              episodePublicId={context.episodeId}
              seriesPublicId={context.seriesId}
              tenantId={context.tenantId}
              translationLocale={translation.locale}
            />
          ) : null}
        </TranslationTabs>
      ) : null}
    </EpisodeTitleForm>
  );
};

const EpisodePricingSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, currency, seriesResult] = await Promise.all([
    loadEpisode(context),
    getTenantCurrency(context.tenantId),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.pricing.error" />}
      />
    );
  }

  // A price shown or entered in no currency is a number nobody can read.
  if (!currency) {
    const t = await getMessagesFor(context.locale);

    return (
      <EpisodeSectionError
        message={t("admin.series.episodes.currency_unavailable")}
        title={<Message message="admin.series.episodes.pricing.error" />}
      />
    );
  }

  const {
    previewPageCount,
    price,
    readingPeriodHours,
    rentalPeriodHours,
    rentalPrice,
  } = episodeResult.episode;

  // Only the note on a preview past the last page needs the pages, so a read
  // that fails leaves that note out rather than the form.
  const imagesResult = await listEpisodeImages(
    { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
    context.locale
  );

  await redirectToLoginIfSessionRejected(imagesResult);

  // An episode that is not rented offers the series' period, so renting it
  // takes only a price. A series that could not be read offers none.
  const seriesRentalPeriodHours = seriesResult.ok
    ? seriesResult.series.rentalPeriodHours
    : 0;

  const initialRentalPeriodHours =
    rentalPrice > 0 ? rentalPeriodHours : seriesRentalPeriodHours;

  // The price input is uncontrolled, so a refresh that brings another
  // currency, from an image upload or a reorder on this screen, would keep the
  // amount typed in the old one beside the new currency the form sends with it.
  // The currency is in the key so that the form starts over in it instead.
  return (
    <EpisodePricingForm
      action={updateEpisodePricingAction}
      currency={currency}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialPreviewPageCount={previewPageCount}
      initialPrice={price}
      initialReadingPeriodHours={readingPeriodHours}
      initialRentalPeriodHours={initialRentalPeriodHours}
      initialRentalPrice={rentalPrice}
      key={`${context.episodeId}:pricing:${currency}:${price}:${readingPeriodHours}:${rentalPrice}:${initialRentalPeriodHours}:${previewPageCount}`}
      pageCount={imagesResult.ok ? imagesResult.images.length : undefined}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
    />
  );
};

/**
 * Whether the tenant requires review. A read that failed is taken as not
 * requiring it, which shows the episode screen as it is without review: the
 * API still holds a reviewed episode back, and refuses what this would offer.
 */
const readReviewRequired = async ({
  locale,
  tenantId,
}: EditEpisodeContext): Promise<boolean> => {
  const result = await getTenantEpisodeReviewSettings(tenantId, locale);

  await redirectToLoginIfSessionRejected(result);

  return result.ok && result.episodeReviewRequired;
};

/**
 * Whether the signed-in member is held off the changes that would send an
 * approved episode back to review: an Editor, on a published episode, while
 * the tenant requires review. A published episode is not reviewed again, so
 * the API leaves those changes to a Tenant admin, and refuses them to an
 * Editor only once the form is sent.
 */
const readPublishedEpisodeHeld = async (
  context: EditEpisodeContext
): Promise<boolean> => {
  const [episodeResult, reviewRequired, editorButNotAdmin] = await Promise.all([
    loadEpisode(context),
    readReviewRequired(context),
    isSignedInTenantEditorButNotAdmin(context.tenantId),
  ]);

  return (
    editorButNotAdmin &&
    reviewRequired &&
    episodeResult.ok &&
    episodeResult.episode.status === "published"
  );
};

/**
 * The note over a tab whose controls {@link PublishedEpisodeFieldset}
 * disables, saying who makes those changes and how an Editor gets them back.
 */
const PublishedEpisodeNotice = async ({ params }: EditEpisodeSectionProps) => {
  const held = await readPublishedEpisodeHeld(
    await resolveEditEpisodeContext(params)
  );

  if (!held) {
    return null;
  }

  return (
    <FormMessage>
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="admin.series.episodes.published_admin_only" />
      </Suspense>
    </FormMessage>
  );
};

/**
 * A section whose change would send an approved episode back to review,
 * disabled for a member {@link readPublishedEpisodeHeld} holds off and left
 * as it is for everyone else. The fieldset lays out as its children would.
 */
const PublishedEpisodeFieldset = async ({
  children,
  params,
}: EditEpisodeSectionProps & { children: ReactNode }) => {
  const held = await readPublishedEpisodeHeld(
    await resolveEditEpisodeContext(params)
  );

  if (!held) {
    return children;
  }

  return (
    <Fieldset className="contents" disabled>
      {children}
    </Fieldset>
  );
};

const EpisodeScheduleSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, timeZone, reviewRequired] = await Promise.all([
    loadEpisode(context),
    readTenantTimeZone(context.tenantId),
    readReviewRequired(context),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.schedule_error" />}
      />
    );
  }

  const { episode } = episodeResult;

  // A scheduled episode a Tenant admin has not got in front of them: one sent
  // back, or one scheduled before the tenant required review.
  const awaitsSubmission =
    reviewRequired &&
    episode.status === "scheduled" &&
    (episode.reviewState === "" || episode.reviewState === "returned");

  return (
    <EpisodeScheduleForm
      action={updateEpisodeScheduleAction}
      episodeId={episode.id}
      episodePublicId={context.episodeId}
      key={`${context.episodeId}:schedule:${episode.scheduledAt}:${timeZone ?? ""}`}
      reviewRequired={reviewRequired}
      scheduledAt={episode.scheduledAt}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
      timeZone={timeZone}
    >
      {awaitsSubmission ? (
        <TenantEditorOnly>
          <EpisodeReviewSubmitForm
            action={submitEpisodeForReviewAction}
            episodeId={episode.id}
            episodePublicId={context.episodeId}
            returned={episode.reviewState === "returned"}
            seriesPublicId={context.seriesId}
            tenantId={context.tenantId}
          />
        </TenantEditorOnly>
      ) : null}
    </EpisodeScheduleForm>
  );
};

/**
 * The episode's review, while the tenant requires one: nothing at all while
 * it does not, so a tenant that never turned review on sees the screen it
 * always had.
 */
const EpisodeReviewSectionData = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, timeZone, reviewRequired] = await Promise.all([
    loadEpisode(context),
    getTenantDisplayTimeZone(context.tenantId),
    readReviewRequired(context),
  ]);

  if (!reviewRequired) {
    return null;
  }

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.review.error" />}
      />
    );
  }

  const { episode } = episodeResult;

  const reviewsResult = await listEpisodeReviews(
    { episodeId: episode.id, tenantId: context.tenantId },
    context.locale
  );

  await redirectToLoginIfSessionRejected(reviewsResult);

  if (!reviewsResult.ok) {
    return (
      <EpisodeSectionError
        message={reviewsResult.message}
        title={<Message message="admin.series.episodes.review.error" />}
      />
    );
  }

  return (
    <EpisodeReviewSection
      locale={context.locale}
      rounds={reviewsResult.rounds}
      state={episode.reviewState}
      timeZone={timeZone}
    >
      {episode.status === "scheduled" && episode.reviewState === "in_review" ? (
        <TenantAdminOnly>
          <EpisodeReviewDecisionForm
            action={decideEpisodeReviewAction}
            episodeId={episode.id}
            episodePublicId={context.episodeId}
            seriesPublicId={context.seriesId}
            tenantId={context.tenantId}
          />
        </TenantAdminOnly>
      ) : null}
    </EpisodeReviewSection>
  );
};

const EpisodeAvailabilitySection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult] = await Promise.all([
    loadEpisode(context),
    // Only to name what the option that follows the series follows, so a read
    // that failed leaves it unnamed rather than the form unusable.
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.availability.error" />}
      />
    );
  }

  return (
    <EpisodeAvailabilityForm
      action={updateEpisodeAvailabilityAction}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialAvailability={episodeResult.episode.availability}
      key={`${context.episodeId}:${episodeResult.episode.availability}`}
      seriesAvailability={
        seriesResult.ok ? seriesResult.series.availability : undefined
      }
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
    />
  );
};

const EpisodePurchaseAvailabilitySection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult, purchaseSettingsResult] =
    await Promise.all([
      loadEpisode(context),
      // Likewise only to name the place of sale the series follows; a series
      // that sets none follows the tenant's default.
      getSeries({ publicId: context.seriesId }),
      getTenantPurchaseSettings(context.tenantId, context.locale),
    ]);

  await redirectToLoginIfSessionRejected(purchaseSettingsResult);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={
          <Message message="admin.series.episodes.purchase_availability.error" />
        }
      />
    );
  }

  return (
    <EpisodePurchaseAvailabilityForm
      action={updateEpisodePurchaseAvailabilityAction}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialPurchaseAvailability={episodeResult.purchaseAvailability}
      key={`${context.episodeId}:purchase:${episodeResult.purchaseAvailability}`}
      seriesPublicId={context.seriesId}
      seriesPurchaseAvailability={
        seriesResult.ok && purchaseSettingsResult.ok
          ? resolvePurchaseAvailability(
              purchaseSettingsResult.settings.purchaseAvailability,
              seriesResult.purchaseAvailability
            )
          : undefined
      }
      tenantId={context.tenantId}
    />
  );
};

const EpisodeFreeWindowsSectionData = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, timeZone] = await Promise.all([
    loadEpisode(context),
    readTenantTimeZone(context.tenantId),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={
          <Message message="admin.series.episodes.free_windows.list_error" />
        }
      />
    );
  }

  const freeWindowsResult = await listEpisodeFreeWindows({
    episodeId: episodeResult.episode.id,
  });

  // A failed read hands back no windows, and "nothing scheduled" next to a
  // form would invite scheduling over a window nobody could see.
  if (!freeWindowsResult.ok) {
    return (
      <EpisodeSectionError
        message={freeWindowsResult.message}
        title={
          <Message message="admin.series.episodes.free_windows.list_error" />
        }
      />
    );
  }

  // The form keeps its dates as typed, so the windows are in the key: a
  // window it created, or one added or deleted elsewhere, starts it over.
  return (
    <EpisodeFreeWindowsSection
      createAction={createEpisodeFreeWindowAction}
      deleteAction={deleteEpisodeFreeWindowAction}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      freeWindows={freeWindowsResult.freeWindows}
      key={`${context.episodeId}:free-windows:${timeZone ?? ""}:${freeWindowsResult.freeWindows.map(({ id }) => id).join(",")}`}
      locale={context.locale}
      now={Temporal.Now.instant()}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
      timeZone={timeZone}
    />
  );
};

const EpisodeCampaignPricesSectionData = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, currency, timeZone] = await Promise.all([
    loadEpisode(context),
    getTenantCurrency(context.tenantId),
    readTenantTimeZone(context.tenantId),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  // A campaign price shown or entered in no currency is a number nobody can
  // read, as the episode's own price is.
  if (!currency) {
    const t = await getMessagesFor(context.locale);

    return (
      <EpisodeSectionError
        message={t("admin.series.episodes.currency_unavailable")}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  const campaignPricesResult = await listEpisodeCampaignPrices({
    episodeId: episodeResult.episode.id,
  });

  // A failed read hands back no campaigns, and "nothing scheduled" next to a
  // form would invite scheduling over a campaign nobody could see.
  if (!campaignPricesResult.ok) {
    return (
      <EpisodeSectionError
        message={campaignPricesResult.message}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  // The price input is uncontrolled, so the currency is in the key for the
  // reason the pricing form's is: a refresh that brings another currency
  // starts the form over in it. The dates are kept as typed, so the campaigns
  // are in it too: a campaign the form created, or one added or deleted
  // elsewhere, starts it over.
  return (
    <EpisodeCampaignPricesSection
      campaignPrices={campaignPricesResult.campaignPrices}
      createAction={createEpisodeCampaignPriceAction}
      currency={currency}
      deleteAction={deleteEpisodeCampaignPriceAction}
      episodeId={episodeResult.episode.id}
      episodePrice={episodeResult.episode.price}
      episodePublicId={context.episodeId}
      key={`${context.episodeId}:campaign:${currency}:${timeZone ?? ""}:${campaignPricesResult.campaignPrices.map(({ id }) => id).join(",")}`}
      locale={context.locale}
      now={Temporal.Now.instant()}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
      timeZone={timeZone}
    />
  );
};

const EpisodeCreditsSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);
  const { tenantId } = context;

  const [episodeResult, creatorsResult, creatorRolesResult, sharesLocked] =
    await Promise.all([
      loadEpisode(context),
      listAllCreators(),
      listCreatorRoles(),
      isSignedInTenantEditorButNotAdmin(tenantId),
    ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.credits_error" />}
      />
    );
  }

  const creditsResult = await listEpisodeCredits({
    episodeId: episodeResult.episode.id,
  });

  if (!creditsResult.ok) {
    return (
      <EpisodeSectionError
        message={creditsResult.message}
        title={<Message message="admin.series.episodes.credits_error" />}
      />
    );
  }

  // The form keeps its rows as typed, so the saved credits are in the key: a
  // save starts it over from what the server stored, the source of each
  // credit included.
  return (
    <EpisodeCreatorCreditsForm
      action={replaceEpisodeCreditsAction}
      creatorRoles={creatorRolesResult.creatorRoles}
      creatorRolesErrorMessage={
        creatorRolesResult.ok ? undefined : creatorRolesResult.message
      }
      creators={creatorsResult.creators}
      creatorsErrorMessage={
        creatorsResult.ok ? undefined : creatorsResult.message
      }
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialCredits={creditsResult.credits}
      key={`${context.episodeId}:credits:${creditsResult.credits
        .map(
          ({ creatorId, roleId, shareBps, source }) =>
            `${creatorId}/${roleId}/${shareBps}/${source}`
        )
        .join(",")}`}
      seriesPublicId={context.seriesId}
      sharesLocked={sharesLocked}
      tenantId={tenantId}
    />
  );
};

const EpisodePagesSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult] = await Promise.all([
    loadEpisode(context),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.pages_error" />}
      />
    );
  }

  if (!seriesResult.ok) {
    if (seriesResult.notFound) {
      notFound();
    }

    return (
      <EpisodeSectionError
        message={seriesResult.message}
        title={<Message message="admin.series.episodes.pages_error" />}
      />
    );
  }

  return (
    <EpisodePagesForm
      episodeId={episodeResult.episode.id}
      episodeTitle={episodeResult.episode.title}
      seriesId={seriesResult.series.id}
      seriesTitle={seriesResult.series.title}
    />
  );
};

/**
 * Whether the member may reorder, replace, and delete the pages: an Editor or
 * a Tenant admin, unless {@link readPublishedEpisodeHeld} holds them off.
 */
const canEditEpisodePages = async (
  context: EditEpisodeContext
): Promise<boolean> => {
  const [editor, held] = await Promise.all([
    isSignedInTenantEditor(context.tenantId),
    readPublishedEpisodeHeld(context),
  ]);

  return editor && !held;
};

/** How to reorder, replace, and delete the pages, to a member who may. */
const EpisodeImageListDescription = async ({
  params,
}: EditEpisodeSectionProps) => {
  const canEdit = await canEditEpisodePages(
    await resolveEditEpisodeContext(params)
  );

  if (!canEdit) {
    return null;
  }

  return (
    <ConsoleSection.Description>
      <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
        <Message message="admin.series.episodes.image_list_description" />
      </Suspense>
    </ConsoleSection.Description>
  );
};

const EpisodeImageList = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);
  const episodeResult = await loadEpisode(context);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.image_list_error" />}
      />
    );
  }

  const [imagesResult, canEdit] = await Promise.all([
    listEpisodeImages(
      { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
      context.locale
    ),
    canEditEpisodePages(context),
  ]);

  await redirectToLoginIfSessionRejected(imagesResult);

  // A failed read hands back an empty `images`, so the "nothing uploaded yet"
  // state has to stay behind `imagesResult.ok`; otherwise the section says the
  // images are missing and that they were never uploaded, in the same breath.
  if (!imagesResult.ok) {
    return (
      <EpisodeSectionError
        message={imagesResult.message}
        title={<Message message="admin.series.episodes.image_list_error" />}
      />
    );
  }

  if (imagesResult.images.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.series.episodes.image_list_empty" />
        </Suspense>
      </p>
    );
  }

  return (
    <EpisodeImagesSortableGrid
      canEdit={canEdit}
      deleteAction={deleteEpisodeImageAction}
      episodeId={episodeResult.episode.id}
      images={imagesResult.images}
      reorderAction={reorderEpisodeImagesAction}
    />
  );
};

const EpisodeReadingLayoutSection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult] = await Promise.all([
    loadEpisode(context),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.layout.error" />}
      />
    );
  }

  const imagesResult = await listEpisodeImages(
    { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
    context.locale
  );

  await redirectToLoginIfSessionRejected(imagesResult);

  return (
    <EpisodeReadingLayoutForm
      action={updateEpisodeLayoutAction}
      episodeId={episodeResult.episode.id}
      episodePublicId={context.episodeId}
      initialLayout={episodeResult.layout}
      key={`${context.episodeId}:${episodeResult.layout.readingDirection}:${episodeResult.layout.spreadStartIndex ?? ""}`}
      pageCount={imagesResult.ok ? imagesResult.images.length : undefined}
      seriesLayout={seriesResult.ok ? seriesResult.readingLayout : undefined}
      seriesPublicId={context.seriesId}
      tenantId={context.tenantId}
    />
  );
};

/**
 * The pages as the storefront reader turns them, in their saved order and the
 * layout the episode resolves to. It reads what the image list and the layout
 * form read, so a reorder, an upload, or a layout update that refreshes them
 * refreshes this as well.
 */
const EpisodePreviewSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult] = await Promise.all([
    loadEpisode(context),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.preview.error" />}
      />
    );
  }

  // An episode that follows its series turns the way the series does, so
  // without the series there is no direction to preview in.
  if (!seriesResult.ok) {
    if (seriesResult.notFound) {
      notFound();
    }

    return (
      <EpisodeSectionError
        message={seriesResult.message}
        title={<Message message="admin.series.episodes.preview.error" />}
      />
    );
  }

  const [imagesResult, t] = await Promise.all([
    listEpisodeImages(
      { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
      context.locale
    ),
    getMessagesFor(context.locale),
  ]);

  await redirectToLoginIfSessionRejected(imagesResult);

  // A failed read hands back an empty `images`, which would preview as an
  // episode with no pages.
  if (!imagesResult.ok) {
    return (
      <EpisodeSectionError
        message={imagesResult.message}
        title={<Message message="admin.series.episodes.preview.error" />}
      />
    );
  }

  const layout = resolveReadingLayout(
    episodeResult.layout,
    seriesResult.readingLayout
  );

  const pages = toViewerPages(
    episodeResult.episode.title,
    imagesResult.images,
    (values) => t("admin.series.episodes.preview.page_title", values)
  );

  // The viewer takes the direction and the spread start only as it mounts,
  // so a change to either, or to the pages, starts it over.
  return (
    <EpisodePreview
      key={`${layout.readingDirection}:${layout.spreadStartIndex}:${pages.map((page) => page.id).join(",")}`}
      layout={layout}
      pages={pages}
      renewPageUrls={renewEpisodePreviewUrlsAction.bind(
        null,
        context.tenantId,
        episodeResult.episode.id
      )}
    />
  );
};

const EpisodeEyeCatchSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);
  const episodeResult = await loadEpisode(context);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.eye_catch.error" />}
      />
    );
  }

  const { episode } = episodeResult;

  return (
    // Both cards hold the picked file and the chosen ratio in local state,
    // so the tab is keyed by the episode it belongs to: moving to another
    // episode remounts it rather than leaving that state behind.
    <div className="grid gap-6" key={episode.publicId}>
      <EpisodeEyeCatchForm
        action={updateEpisodeEyeCatchAction}
        episode={episode}
        tenantId={context.tenantId}
      />
      <EyeCatchAspectImages
        entity="episode"
        id={episode.id}
        tenantId={context.tenantId}
        uploadAction={uploadEpisodeEyeCatchAspectImageAction}
        variants={episode.eyeCatchImageVariants}
      />
    </div>
  );
};

/**
 * Deleting the episode, for a Tenant admin alone: the API refuses anyone else.
 * The dialog asks for the title the episode is saved under, and the series'
 * internal id clears the volumes that held it.
 */
const EpisodeDeleteSection = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult] = await Promise.all([
    loadEpisode(context),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.delete.error" />}
      />
    );
  }

  if (!seriesResult.ok) {
    if (seriesResult.notFound) {
      notFound();
    }

    return (
      <EpisodeSectionError
        message={seriesResult.message}
        title={<Message message="admin.series.episodes.delete.error" />}
      />
    );
  }

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Message message="admin.series.episodes.delete.title" />
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Message message="admin.series.episodes.delete.description" />
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          <EpisodeDeleteDialog
            action={deleteEpisodeAction}
            episodeId={episodeResult.episode.id}
            episodePublicId={context.episodeId}
            // A rename remounts the dialog with the title it now has to match.
            key={`${context.episodeId}:delete:${episodeResult.episode.title}`}
            seriesId={seriesResult.series.id}
            seriesPublicId={context.seriesId}
            tenantId={context.tenantId}
            title={episodeResult.episode.title}
          />
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
    </ConsoleSection.Root>
  );
};

/** The sections below, while the tab and the operator's role are read. */
const EditEpisodeSectionsSkeleton = () => (
  <div className="grid gap-6">
    <Skeleton className="h-40" />
    <Skeleton className="h-40" />
    <Skeleton className="h-40" />
  </div>
);

/**
 * What the tab the URL names holds. The preview belongs to the basic tab: it
 * turns the pages, which the eye-catch tab does not show.
 */
const EditEpisodeTabContent = async ({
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
              <EpisodeFreeWindowsSectionData params={params} />
            </Suspense>
          </EpisodeSectionBoundary>
          <EpisodeSectionBoundary
            title={
              <Message message="admin.series.episodes.campaign_prices.list_error" />
            }
          >
            <Suspense fallback={<Skeleton className="h-40" />}>
              <EpisodeCampaignPricesSectionData params={params} />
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
