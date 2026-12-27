import { Message } from "#components/message";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { listEpisodeImages } from "#lib/episode";
import { getSeries } from "#lib/series";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { updateEpisodeLayoutAction } from "../_lib/layout-actions";
import { EpisodeReadingLayoutForm } from "./episode-reading-layout-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeReadingLayoutSection = async ({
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
      initialLayout={episodeResult.layout}
      key={`${context.episodeId}:${episodeResult.layout.readingDirection}:${episodeResult.layout.spreadStartIndex ?? ""}`}
      pageCount={imagesResult.ok ? imagesResult.images.length : undefined}
      seriesLayout={seriesResult.ok ? seriesResult.readingLayout : undefined}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
    />
  );
};
