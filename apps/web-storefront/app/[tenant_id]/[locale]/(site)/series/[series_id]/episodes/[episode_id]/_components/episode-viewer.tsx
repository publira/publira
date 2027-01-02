import { toViewerPages } from "@publira/comic-viewer-shell";
import * as EmptyState from "@publira/ui-components/empty-state";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import { Suspense } from "react";

import * as EpisodeReaction from "#components/episode-reaction";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import type { TenantSales } from "#lib/app-payments";
import type {
  EpisodeDetail,
  EpisodeImageItem,
  EpisodeNeighborItem,
  EpisodeSeriesSummary,
  SeriesCommentMode,
} from "#lib/catalog";
import { episodePath } from "#lib/episode-path";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getMyReadingPosition } from "#lib/reading-position";
import { resolveAccessToken } from "#lib/session";
import { getTenantId } from "#lib/tenant-id";
import { getMyViewerPreferences } from "#lib/viewer-preferences";

import { resumePageIndex } from "../_lib/reading-position";
import { VIEWER_HEIGHT_CLASS } from "../_lib/viewer-layout";
import { saveWideViewerAction } from "../_lib/wide-viewer-action";
import { EpisodeBodyNotice } from "./episode-body-notice";
import { EpisodeComicViewer } from "./episode-comic-viewer";
import { EpisodeComments, EpisodeCommentsSkeleton } from "./episode-comments";
import { EpisodeNeighborKeyNavigation } from "./episode-neighbor-key-navigation";
import { EpisodeNextEpisodeOffer } from "./episode-next-episode-offer";
import { EpisodeReactionControl } from "./episode-reaction-control";
import { EpisodeReadRecorder } from "./episode-read-recorder";
import { EpisodeReadingPositionRecorder } from "./episode-reading-position-recorder";
import { EpisodeTipControl } from "./episode-tip-control";

/**
 * The reader itself, with the page it opens at and the recorders that keep
 * that page up to date.
 *
 * The reading position is read here rather than alongside the episode body,
 * because a free episode reaches this component without a session ever being
 * resolved. It is read uncached and awaited before the viewer mounts: the page
 * the reader resumes on is the page the viewer draws first, not one it jumps
 * to once the reader is already looking at the first page. The viewer
 * preferences are read beside it, so a wide viewer is wide from its first paint.
 *
 * What a reader does once they have finished — react to the episode, tip its
 * Authors, open the next one, read what others said about it, say something
 * themselves — is the page after the last one. None of it is offered before
 * the pages have been turned, because none of it is a reader's to give or to
 * read until then.
 */
export const EpisodeViewer = async ({
  commentMode,
  commentToken,
  episode,
  images,
  nextEpisode,
  nextFreeEpisode,
  previousEpisode,
  renewPageUrls,
  sales,
  series,
  timeZone,
  tipAmounts,
}: {
  /** The series' resolved comment mode from GetSeriesDetail. */
  commentMode: SeriesCommentMode;
  /** Cursor of the comment page the URL asks for. Empty on the newest page. */
  commentToken: string;
  episode: EpisodeDetail;
  images: EpisodeImageItem[];
  /** Absent on the last published episode of the series. */
  nextEpisode?: EpisodeNeighborItem;
  /** The first later episode every reader may open; absent when none is. */
  nextFreeEpisode?: EpisodeNeighborItem;
  /** Absent on the first one. */
  previousEpisode?: EpisodeNeighborItem;
  /** Reads the pages' URLs again; see `EpisodeComicViewer`. */
  renewPageUrls?: () => Promise<Record<string, string>>;
  /** Where the tenant can sell an episode, for what the next one costs. */
  sales: TenantSales;
  series: EpisodeSeriesSummary;
  /** The tenant's time zone, for the end of a campaign on the next episode. */
  timeZone: string;
  /** What a reader may tip the Authors, in the minor unit of the currency. */
  tipAmounts: readonly number[];
}) => {
  // An episode whose pages are not published yet says so and nothing else,
  // so the catalog the reader's own chrome needs is read past the guard.
  if (images.length === 0) {
    return (
      <EpisodeBodyNotice>
        <EmptyState.Root>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="mx-auto h-4 w-72" />}>
              <Message message="storefront.episode.images_empty" />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Root>
      </EpisodeBodyNotice>
    );
  }

  const locale = await getLocale();

  const [t, tenantId, accessToken] = await Promise.all([
    getMessagesFor(locale),
    getTenantId(),
    resolveAccessToken(),
  ]);

  const [savedPageIndex, viewerPreferences] = await Promise.all([
    getMyReadingPosition({
      accessToken,
      tenantId,
      episodeId: episode.id,
    }),
    getMyViewerPreferences({ accessToken, tenantId }),
  ]);

  const returnTo = episodePath(series.publicId, episode.publicId);

  const nextHref = nextEpisode
    ? episodePath(series.publicId, nextEpisode.publicId)
    : undefined;

  const previousHref = previousEpisode
    ? episodePath(series.publicId, previousEpisode.publicId)
    : undefined;

  return (
    // A wide viewer fills the window, and the header gives way to it.
    <div
      className={cn(VIEWER_HEIGHT_CLASS, "w-full has-data-wide-viewer:h-svh")}
    >
      <EpisodeComicViewer
        endPage={
          <div className="grid justify-items-center gap-6">
            <div className="flex flex-wrap items-center justify-center gap-4">
              <SectionErrorBoundary
                title={
                  <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                    <Message message="storefront.episode.reaction.control_error" />
                  </Suspense>
                }
              >
                <Suspense fallback={<EpisodeReaction.Skeleton />}>
                  <EpisodeReactionControl
                    episodeId={episode.id}
                    ratingCount={episode.ratingCount}
                    returnTo={returnTo}
                    seriesPublicId={series.publicId}
                    tenantId={tenantId}
                  />
                </Suspense>
              </SectionErrorBoundary>
              <SectionErrorBoundary
                title={
                  <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                    <Message message="storefront.episode.tip.control_error" />
                  </Suspense>
                }
              >
                <Suspense fallback={null}>
                  <EpisodeTipControl
                    amounts={tipAmounts}
                    episode={episode}
                    returnTo={returnTo}
                    sales={sales}
                    seriesPublicId={series.publicId}
                    tenantId={tenantId}
                  />
                </Suspense>
              </SectionErrorBoundary>
            </div>
            {/* Nothing in its place on the latest episode: that the reader
                has caught up, and the control that follows the series, are
                `EpisodeEndPanel`'s to say, under the reader. */}
            {nextEpisode ? (
              <EpisodeNextEpisodeOffer
                sales={sales}
                nextEpisode={nextEpisode}
                nextFreeEpisode={nextFreeEpisode}
                series={series}
                tenantId={tenantId}
                timeZone={timeZone}
              />
            ) : null}
            {commentMode === "disabled" ? null : (
              <SectionErrorBoundary
                title={
                  <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                    <Message message="storefront.episode.comments.list_error" />
                  </Suspense>
                }
              >
                <Suspense fallback={<EpisodeCommentsSkeleton />}>
                  <EpisodeComments
                    commentMode={commentMode}
                    episodeId={episode.id}
                    episodePublicId={episode.publicId}
                    seriesPublicId={series.publicId}
                    tenantId={tenantId}
                    token={commentToken}
                  />
                </Suspense>
              </SectionErrorBoundary>
            )}
          </div>
        }
        initialPageIndex={
          // A URL naming a page of comments was followed from the comment page,
          // so that is where it opens rather than where the reader left off.
          commentToken
            ? images.length
            : resumePageIndex(savedPageIndex, images.length)
        }
        nextEpisodeHref={nextHref}
        pages={toViewerPages(episode.title, images, (values) =>
          t("storefront.episode.viewer.page_title", values)
        )}
        previousEpisodeHref={previousHref}
        readingDirection={episode.readingDirection}
        renewPageUrls={renewPageUrls}
        saveWideViewer={
          accessToken ? saveWideViewerAction.bind(null, tenantId) : undefined
        }
        spreadStartIndex={episode.spreadStartIndex}
        wideViewerEnabled={viewerPreferences.wideViewerEnabled}
      >
        <EpisodeReadRecorder episode={episode} />
        {accessToken ? (
          <EpisodeReadingPositionRecorder episode={episode} />
        ) : null}
        <EpisodeNeighborKeyNavigation
          nextHref={nextHref}
          previousHref={previousHref}
        />
      </EpisodeComicViewer>
    </div>
  );
};
