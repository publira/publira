import { notFound } from "next/navigation";

import { Message } from "#components/message";
import { getSeries } from "#lib/series";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import { EpisodePagesForm } from "./episode-pages-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodePagesSection = async ({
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
