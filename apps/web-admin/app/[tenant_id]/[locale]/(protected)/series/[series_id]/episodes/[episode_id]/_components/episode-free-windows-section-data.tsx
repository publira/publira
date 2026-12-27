import { Message } from "#components/message";
import { listEpisodeFreeWindows } from "#lib/episode-free-window";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import {
  createEpisodeFreeWindowAction,
  deleteEpisodeFreeWindowAction,
} from "../_lib/free-window-actions";
import { EpisodeFreeWindowsSection } from "./episode-free-windows-section";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeFreeWindowsSectionData = async ({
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
      freeWindows={freeWindowsResult.freeWindows}
      key={`${context.episodeId}:free-windows:${timeZone ?? ""}:${freeWindowsResult.freeWindows.map(({ id }) => id).join(",")}`}
      locale={context.locale}
      now={Temporal.Now.instant()}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
      timeZone={timeZone}
    />
  );
};
