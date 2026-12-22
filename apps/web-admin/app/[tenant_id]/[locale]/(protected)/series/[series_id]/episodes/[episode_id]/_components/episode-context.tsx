import { notFound } from "next/navigation";

import { Message } from "#components/message";
import { getEpisode } from "#lib/episode";
import { getSeries } from "#lib/series";

/** The series and the episode by title, each by its public ID when its read failed. */
export const EpisodeContext = async ({
  episodePublicId,
  seriesPublicId,
}: {
  episodePublicId: string;
  seriesPublicId: string;
}) => {
  const [episode, series] = await Promise.all([
    getEpisode({ publicId: episodePublicId, seriesPublicId }),
    getSeries({ publicId: seriesPublicId }),
  ]);

  if ((!episode.ok && episode.notFound) || (!series.ok && series.notFound)) {
    notFound();
  }

  return (
    <Message
      message="admin.series.episodes.context"
      values={{
        episode: episode.ok ? episode.episode.title : episodePublicId,
        series: series.ok ? series.series.title : seriesPublicId,
      }}
    />
  );
};
