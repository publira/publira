import { Message } from "#components/message";
import { getSeries } from "#lib/series";

import { updateEpisodeAvailabilityAction } from "../_lib/availability-actions";
import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { EpisodeAvailabilityForm } from "./episode-availability-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeAvailabilitySection = async ({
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
      initialAvailability={episodeResult.episode.availability}
      key={`${context.episodeId}:${episodeResult.episode.availability}`}
      seriesAvailability={
        seriesResult.ok ? seriesResult.series.availability : undefined
      }
      target={toEpisodeTarget(context, episodeResult.episode.id)}
    />
  );
};
