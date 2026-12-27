import { EyeCatchAspectImages } from "#components/eye-catch/aspect-images";
import { Message } from "#components/message";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import {
  updateEpisodeEyeCatchAction,
  uploadEpisodeEyeCatchAspectImageAction,
} from "../_lib/eye-catch-actions";
import { EpisodeEyeCatchForm } from "./episode-eye-catch-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeEyeCatchSection = async ({
  params,
}: EditEpisodeSectionProps) => {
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
