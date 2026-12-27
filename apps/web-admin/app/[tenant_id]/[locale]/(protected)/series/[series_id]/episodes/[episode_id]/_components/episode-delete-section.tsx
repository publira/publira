import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { notFound } from "next/navigation";

import { Message } from "#components/message";
import { getSeries } from "#lib/series";

import { deleteEpisodeAction } from "../_lib/delete-actions";
import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { EpisodeDeleteDialog } from "./episode-delete-dialog";
import { EpisodeSectionError } from "./episode-section-error";

/**
 * Deleting the episode, for a Tenant admin alone: the API refuses anyone else.
 * The dialog asks for the title the episode is saved under, and the series'
 * internal id clears the volumes that held it.
 */
export const EpisodeDeleteSection = async ({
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
            // A rename remounts the dialog with the title it now has to match.
            key={`${context.episodeId}:delete:${episodeResult.episode.title}`}
            seriesId={seriesResult.series.id}
            target={toEpisodeTarget(context, episodeResult.episode.id)}
            title={episodeResult.episode.title}
          />
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
    </ConsoleSection.Root>
  );
};
