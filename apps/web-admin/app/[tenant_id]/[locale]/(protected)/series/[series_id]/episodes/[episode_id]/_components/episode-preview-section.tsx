import { toViewerPages } from "@publira/comic-viewer-shell";
import { notFound } from "next/navigation";

import { Message } from "#components/message";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { listEpisodeImages } from "#lib/episode";
import { getMessagesFor } from "#lib/messages";
import { resolveReadingLayout } from "#lib/reading-layout";
import { getSeries } from "#lib/series";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import { renewEpisodePreviewUrlsAction } from "../_lib/image-actions";
import { EpisodePreview } from "./episode-preview";
import { EpisodeSectionError } from "./episode-section-error";

/**
 * The pages as the storefront reader turns them, in their saved order and the
 * layout the episode resolves to. It reads what the image list and the layout
 * form read, so a reorder, an upload, or a layout update that refreshes them
 * refreshes this as well.
 */
export const EpisodePreviewSection = async ({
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
