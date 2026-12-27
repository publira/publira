import type { EditEpisodePageProps } from "../_lib/edit-episode-context";
import {
  resolveActiveTab,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import { EpisodeTabNav } from "./episode-tab-nav";

export const EditEpisodeTabNav = async ({
  params,
  searchParams,
}: Pick<EditEpisodePageProps, "params" | "searchParams">) => {
  const [{ episodeId, seriesId }, activeTab] = await Promise.all([
    resolveEditEpisodeContext(params),
    resolveActiveTab(searchParams),
  ]);

  return (
    <EpisodeTabNav
      current={activeTab}
      episodeId={episodeId}
      seriesId={seriesId}
    />
  );
};
