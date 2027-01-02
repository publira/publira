import type { Locale } from "@publira/i18n";

import { listAllEpisodesForTenant } from "#lib/episode";
import type { EpisodeItem } from "#lib/episode";

/**
 * How many of `approved`, episodes a bulk edit has just changed, are back in
 * review. The edit's answer does not say, so the series is listed again, past
 * the entry its tag was cleared from. The edit is saved by then, so a list that
 * cannot be read counts none rather than failing it.
 */
export const countReopenedEpisodes = async (
  approved: readonly EpisodeItem[],
  series: { seriesId: string; tenantId: string },
  locale: Locale
): Promise<number> => {
  if (approved.length === 0) {
    return 0;
  }

  const ids = new Set(approved.map((episode) => episode.id));

  try {
    const listed = await listAllEpisodesForTenant(series, locale);

    return listed.ok
      ? listed.episodes.filter(
          (episode) =>
            ids.has(episode.id) && episode.reviewState === "in_review"
        ).length
      : 0;
  } catch (error) {
    console.warn("[web-admin] countReopenedEpisodes failed", error);

    return 0;
  }
};
