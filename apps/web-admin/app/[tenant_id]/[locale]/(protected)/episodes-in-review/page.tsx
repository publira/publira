import * as ConsolePage from "@publira/layouts/admin/console-page";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { TenantRoleRouteSkeleton } from "#components/tenant-role-gate";
import { cursorPageHrefs, parseCursorSearchParams } from "#lib/cursor-page";
import { listEpisodesInReview } from "#lib/episode-review";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { EpisodesInReviewList } from "./_components/episodes-in-review-list";

type EpisodesInReviewPageProps =
  PageProps<"/[tenant_id]/[locale]/episodes-in-review">;

/**
 * Whether the tenant is known not to require review. A setting that could not
 * be read does not say so, and answering not found for it would report an
 * outage as a screen that does not exist.
 */
const isReviewOff = async (): Promise<boolean> => {
  const result = await getTenantEpisodeReviewSettings();

  return result.ok && !result.episodeReviewRequired;
};

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, reviewOff] = await Promise.all([getMessages(), isReviewOff()]);

  return {
    title: reviewOff
      ? t("admin.not_found.title")
      : t("admin.episodes_in_review.title"),
  };
};

/** The screen exists only while the tenant requires review. */
const ReviewRequiredRoute = async ({ children }: { children: ReactNode }) => {
  if (await isReviewOff()) {
    notFound();
  }

  return children;
};

const EpisodesInReviewData = async ({
  searchParams,
}: Pick<EpisodesInReviewPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const [settings, result, timeZone] = await Promise.all([
    getTenantEpisodeReviewSettings(),
    listEpisodesInReview(parseCursorSearchParams(sp)),
    getTenantDisplayTimeZone(tenantId),
  ]);

  // Turning review off leaves the open rounds in the list, so without the
  // setting nothing says that what it holds still waits for a decision.
  if (!settings.ok) {
    return (
      <EpisodesInReviewList
        episodes={[]}
        listErrorMessage={settings.message}
        locale={locale}
        timeZone={timeZone}
      />
    );
  }

  if (!result.ok) {
    return (
      <EpisodesInReviewList
        episodes={[]}
        listErrorMessage={result.message}
        locale={locale}
        timeZone={timeZone}
      />
    );
  }

  return (
    <EpisodesInReviewList
      {...cursorPageHrefs(result)}
      episodes={result.episodes}
      locale={locale}
      timeZone={timeZone}
    />
  );
};

const EpisodesInReviewPage = ({ searchParams }: EpisodesInReviewPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <ReviewRequiredRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-64" />}>
                  <Message message="admin.episodes_in_review.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/catalog/episodes#episodes-waiting-for-review">
                  <Message message="admin.episodes_in_review.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.episodes_in_review.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.episodes_in_review.list_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<Table.Skeleton />}>
              <EpisodesInReviewData searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </ReviewRequiredRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default EpisodesInReviewPage;
